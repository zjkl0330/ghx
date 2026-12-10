package dev.zjkl.ghx;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicLongArray;

/**
 * 分片下载本体。**故意不 import 任何 android.*** —— 这样同一份代码能在普通 JVM 上
 * 对着本地 HTTP 服务跑集成测试（见 scripts/test-chunked.sh），而不是只能装到手机上赌。
 *
 * 为什么值得做分片：GitHub 的 release 资产单连接常被压到几百 KB/s，而限制通常在
 * 单条 TCP 连接的窗口而不是总带宽，多开几条连接能吃满。但这条路有三个坑，代码里
 * 逐条堵：
 *
 *  1. **必须确认服务器真的认 Range。** 有些反代对 `Range` 视而不见，直接回 200 全文。
 *     这种线路如果按分片写文件，各线程的字节会互相覆盖，出来是个花文件。所以先发
 *     一个 2 字节的探针，只有拿到 `206` + `Content-Range` 才敢分片。
 *  2. **重定向会丢 Range。** GitHub 会 302 到签名地址，跟随重定向时自定义头不一定
 *     被带过去；每一跳都重设 Range 才稳。
 *  3. **压缩会错位。** 若中间层对响应做 gzip，Range 算的是压缩后字节、我们写到文件
 *     的是解压后字节，偏移全错。显式 `Accept-Encoding: identity` 关掉。
 *
 * 分片失败一律降级：删掉半截文件，改用单连接从头下。分片只是「更快」，
 * 不该让原本能下的包变成下不了。
 */
final class ChunkedFetch {

    interface Progress {
        /**
         * @param done  已写字节
         * @param total 总长，0 表示服务器没给
         * @param kbps  瞬时速度 KB/s
         * @param parts 本次实际并发数，1 表示单连接
         */
        void onBytes(long done, long total, double kbps, int parts);
    }

    interface Cancel {
        boolean cancelled();
    }

    static final class Outcome {
        long bytes;
        int parts;
        boolean chunked;
    }

    /** 用户取消，与「网络失败」必须分开：前者不该触发降级重下 */
    static final class Cancelled extends IOException {
        Cancelled() {
            super("已取消");
        }
    }

    /** 分片阶段失败，带上已经下到的量，用来判断值不值得重下 */
    private static final class Partial extends IOException {
        final long done;

        Partial(String msg, long done) {
            super(msg);
            this.done = done;
        }
    }

    private static final int BUF = 64 * 1024;
    /** 同一片最多试几次：第一次失败多半是连接抖动，换条连接往往就过了 */
    private static final int PART_ATTEMPTS = 3;
    private static final int MAX_HOPS = 5;

    /**
     * 建连上限。老版本 8 秒；现在放宽到 30 秒。
     *
     * 8 秒是「判一条线路死了」的尺度，不是「用户能等多久」的尺度。国内到
     * github 的握手经常就在 8–15 秒之间，8 秒一到就掐，看起来是「网络不行」，
     * 其实是软件自己急了。30 秒还没握上手，那才是真的不通。
     */
    static final int CONNECT_MS = 30_000;
    /**
     * 单个 socket 的读上限：一次 read 最多等多久。
     *
     * 注意语义是「这次 read 没等到字节」，不是「整条线路失败」。慢但一直在
     * 动的连接，每次 read 都会很快返回，这个值永远不会触发。
     */
    static final int READ_MS = 60_000;
    /**
     * 整条线路「连续多久没有任何数据」才判定为彻底卡死。
     *
     * **这个值只用来兜「连接建好了、一个字节也不回」这一种死法**，绝不用来
     * 判断「这条线路慢」：v1.8.0 把它设成 12 秒并据此自动换线路，结果是用户
     * 明明选了 A 站，软件自己在 12 秒后悄悄换成 B 站 —— 那既不是用户的选择，
     * 也让人完全看不懂进度条为什么归零。
     *
     * 现在行为是：超时了就直接报错（说清楚是哪条线路、等了多久），**不换线路**，
     * 由用户自己决定要不要换。因此这个窗口给得足够宽（60 秒），只有在真卡死时
     * 才会走到，正常情况下慢速下载绝不会被它打断。
     *
     * 写成可变是为了 JVM 测试能把窗口压到 1 秒内验证，出厂值 60 秒。
     */
    static volatile long STALL_MS = 60_000;

    private static final Set<HttpURLConnection> LIVE =
            Collections.newSetFromMap(new ConcurrentHashMap<HttpURLConnection, Boolean>());
    private static final AtomicBoolean ABORT = new AtomicBoolean(false);
    /** 最近一次「真的收到字节 / 拿到响应头」的时刻，看门狗据此判活 */
    private static final AtomicLong LAST_ACTIVITY = new AtomicLong(0);
    /** 看门狗已经判死了：所有在途连接都被掐断，本次下载不该再重试同一线路 */
    private static final AtomicBoolean STALLED = new AtomicBoolean(false);

    private ChunkedFetch() {}

    /** 掐断所有在途连接。取消按钮与「换线路」都会走到这里 */
    static void abortAll() {
        ABORT.set(true);
        for (HttpURLConnection c : LIVE) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
                // 断开失败无所谓，读循环下一轮会看到 ABORT 并退出
            }
        }
        LIVE.clear();
    }

    private static void resetAbort() {
        ABORT.set(false);
    }

    /* ---------------- 无响应看门狗 ---------------- */

    private static void touch() {
        LAST_ACTIVITY.set(System.currentTimeMillis());
    }

    /**
     * 起一个看门狗：连续 {@link #STALL_MS} 没有任何数据，就把在途连接断掉并报错。
     *
     * **它只负责「别让用户无限等」，不负责挑线路。** v1.8.0 时上层拿它的
     * 判死结果去自动换线路，用户选了哪条都可能被换掉；现在上层只下一条，
     * 这里断掉就等于「这条线路失败了」，界面如实报错。
     *
     * 只在「真的在等数据」的时候算数 —— 拿到响应头、收到一个字节都会 touch()，
     * 所以慢但一直在动的线路不会被误杀，卡的只是完全不说话的那种。
     */
    private static Thread startWatchdog(final Cancel cancel) {
        STALLED.set(false);
        touch();
        Thread t = new Thread(() -> {
            while (true) {
                try {
                    Thread.sleep(200);
                } catch (InterruptedException e) {
                    return;
                }
                if (STALLED.get()) return;
                if (cancel != null && cancel.cancelled()) return;
                if (System.currentTimeMillis() - LAST_ACTIVITY.get() <= STALL_MS) continue;
                STALLED.set(true);
                // 主动断，而不是等 socket 自己超时：read 会立刻抛，省掉剩下的等待
                for (HttpURLConnection c : LIVE) {
                    try {
                        c.disconnect();
                    } catch (Exception ignored) {
                        // 断不开也没关系，读循环下一轮会看到 STALLED
                    }
                }
                return;
            }
        }, "ghx-stall");
        t.setDaemon(true);
        t.start();
        return t;
    }

    private static void stopWatchdog(Thread t) {
        if (t != null) t.interrupt();
    }

    /**
     * 给 JVM 测试用：把「已判死」标记落回 false。
     *
     * STALLED 是 static，正常路径上由 {@link #startWatchdog} 开头清一次。测试里
     * 刻意用一条不说话的线路验证判死，那个 true 会一直挂到下一次 fetch 起看门狗
     * 为止 —— 中间任何一次探针都会在 150ms 后撞上「重试直接放弃」的分支，
     * 干等到窗口用完，报出和实际耗时不符的错。生产代码不该调它。
     */
    static void resetStalledForTest() {
        STALLED.set(false);
    }

    /** 给人看的一句话，界面会原样显示出来 */
    private static String stallText() {
        return "等了 " + Math.max(1, STALL_MS / 1000) + " 秒没有任何数据，这条线路没有响应";
    }

    /**
     * 下载到 part。成功时 part 是完整文件，调用方负责改名。
     *
     * @param wantParts 期望并发数，1 表示不切片；实际片数由总长与 {@link ChunkPlan} 决定
     * @param resume    是否接着上次的 .part 与 .resume 账本继续（v1.1.2 起）
     */
    static Outcome fetch(String url, Map<String, String> headers, File part, long expect,
                         String ua, int wantParts, Progress cb, Cancel cancel) throws IOException {
        return fetch(url, headers, part, expect, ua, wantParts, true, cb, cancel);
    }

    static Outcome fetch(String url, Map<String, String> headers, File part, long expect,
                         String ua, int wantParts, boolean resume, Progress cb, Cancel cancel)
            throws IOException {
        resetAbort();
        Thread wd = startWatchdog(cancel);
        Probe p = null;
        try {
            /*
             * 探针顺手把第一片的连接开好。
             *
             * 以前探针只要 2 个字节，拿到响应头就丢掉，再用一条新连接重新下第一片 ——
             * 在国内线路上这一进一出就是一次完整的 TLS 握手（0.3–1 秒），全落在
             * 「点了下载、进度条不动」的那段空档里。codeload 上更贵：源码 ZIP 是
             * 现打的，重新请求等于让它再生成一遍。
             *
             * 所以非续传时探针要的是开放式区间（`bytes=0-`）：206 就留着这条流写第一片，
             * 200 就留着整条流走单连接。续传的起点不是 0，接了也用不上，仍只探 2 字节。
             */
            long guessTotal = Math.max(0, expect);
            /*
             * 「接着上次下」这个开关默认是开的，但绝大多数下载根本没有半截文件 ——
             * 真正决定能不能复用探针流的是「有没有断点」，不是那个开关。
             */
            boolean fromScratch = !(resume && part.exists() && part.length() > 0);
            long probeEnd = fromScratch ? -1 : 1;

            p = probeWithRetry(url, headers, ua, cancel, probeEnd);
            long total = p.total > 0 ? p.total : guessTotal;
            int parts = ChunkPlan.partsFor(total, wantParts, ChunkPlan.MIN_PART);

            if (p.reuse != null) {
                long[][] r0 = ChunkPlan.ranges(total, parts);
                // 单连接：整条流给 single；分片：第一片必须从 0 开始才接得上
                boolean ok = parts <= 1 ? fromScratch : (r0.length > 0 && r0[0][0] == 0);
                if (!ok) {
                    closeQuietly(p.reuse);
                    p.reuse = null;
                }
            }

            // 先把「上次下到哪」报给界面：续传时进度条应当从 42% 开始，而不是从 0 跳一下。
            // 只在账本能对得上本次片数时才报 —— 上次 8 路、这次改成单线程，账本会被丢弃，
            // 那就该老老实实从 0 开始，别先跳一下再退回去。
            long already = 0;
            if (resume) {
                ResumeState st = ResumeState.load(part, total, parts);
                if (st != null) {
                    for (long q : st.pos) already += q;
                }
            }
            if (already > 0 && total > 0 && already < total) {
                cb.onBytes(already, total, 0, Math.max(1, parts));
            }

            if (p.ranged && parts > 1 && total > 0) {
                try {
                    return chunked(p, total, parts, part, ua, cb, cancel, resume);
                } catch (Cancelled c) {
                    // 用户主动取消：**保留** part 与账本，下次点下载接着下
                    throw c;
                } catch (Partial pf) {
                    // 看门狗已经判死这条路：不要再用单连接试一遍，直接换线路
                    if (STALLED.get()) throw pf;
                    // 已经下了大半就别重来 —— 重下的流量比省下的时间贵
                    if (pf.done >= total / 2) throw pf;
                    // 分片这条路走不通（线路不支持分段）：清掉重来，改走单连接
                    deleteQuietly(part);
                    ResumeState.clear(part);
                } catch (IOException e) {
                    if (cancel.cancelled() || ABORT.get()) throw new Cancelled();
                    if (STALLED.get()) throw e;
                    // 线路抖断：保留断点，下次续传比从头下省得多。
                    // 上层会换线路重试；换到的那条同样认这份账本（总长一致即可）。
                    throw new IOException(e.getMessage() == null ? "分片下载中断" : e.getMessage(), e);
                }
            }
            return single(p, total, part, ua, cb, cancel, resume);
        } catch (Cancelled c) {
            throw c;
        } catch (IOException e) {
            /*
             * 看门狗掐断的连接会以各种面目抛出来（SocketException / EOF / 空 message），
             * 界面需要的是一句能看懂、能据此换线路的话，所以在这里统一口径。
             */
            if (STALLED.get()) throw new IOException(stallText(), e);
            throw e;
        } finally {
            stopWatchdog(wd);
            // 探针连接没被用掉就关掉：挂着会让服务器那头一直等
            if (p != null && p.reuse != null) closeQuietly(p.reuse);
        }
    }

    /* ---------------- 探针 ---------------- */

    private static final class Probe {
        final String url;
        final long total;
        final boolean ranged;
        final int code;
        /**
         * 还能接着用的连接：探针请求的就是第一片的整段、且服务器回 206 时才有。
         * 非空表示「第一片不必再建一次连接」，由 {@link #chunked} 取走后关闭。
         */
        Opened reuse;

        Probe(String url, long total, boolean ranged, int code, Opened reuse) {
            this.url = url;
            this.total = total;
            this.ranged = ranged;
            this.code = code;
            this.reuse = reuse;
        }
    }

    /**
     * 探针失败重发一次。
     *
     * 「第一次请求撞上 503 / 连接被重置」在国内线路上太常见了，直接把这条线路
     * 判死会让用户白丢一条最快的那条。5xx 与网络错误重试一次（间隔 150ms），
     * 4xx 不重试 —— 地址错、没授权，再问一百次也是同样的答案。
     * 看门狗已经判死的线路也不重试：那不是抖动，是根本不说话。
     */
    private static Probe probeWithRetry(String url, Map<String, String> headers, String ua,
                                        Cancel cancel, long end) throws IOException {
        IOException last = null;
        for (int attempt = 1; attempt <= 2; attempt += 1) {
            try {
                return probe(url, headers, ua, cancel, end);
            } catch (Cancelled c) {
                throw c;
            } catch (IOException e) {
                last = e;
                if (STALLED.get()) throw e;
                String m = e.getMessage() == null ? "" : e.getMessage();
                if (m.startsWith("HTTP 4")) throw e;
                if (attempt == 1) {
                    try {
                        Thread.sleep(150);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        throw e;
                    }
                }
            }
        }
        throw last == null ? new IOException("探针失败") : last;
    }

    /**
     * 探一段，看回的是 206 还是 200。
     *
     * 不用 `bytes=0-0`：个别反代把零长度区间当非法请求直接回 416。
     *
     * @param end 请求的区间末字节。`-1` 表示开放式（`bytes=0-`）：服务器支持 Range
     *            时回 206 + 整段，不支持时回 200 整段 —— 两种情况都把连接留下来，
     *            第一片接着用，省掉一次握手，codeload 这类「现打」的地址还省掉一次生成。
     *            传 1 就是只探 2 字节（续传时用，那条流接不上）。
     */
    private static Probe probe(String url, Map<String, String> headers, String ua, Cancel cancel, long end)
            throws IOException {
        long reqEnd = end < 0 ? -1 : Math.max(1, end);
        Opened o = openAt(url, headers, 0, reqEnd, ua, cancel);
        touch();
        boolean keep = false;
        try {
            String cr = o.conn.getHeaderField("Content-Range");
            long total = ChunkPlan.totalFromContentRange(cr);
            if (o.code == 206 && total > 0) {
                // 开放式区间拿到整段：这条连接正好能接着写，不关
                keep = reqEnd != 1;
                return new Probe(o.url, total, true, o.code, keep ? o : null);
            }
            if (o.code == 200) {
                // 不认 Range 的线路：整条流已经在这里了，单连接直接读它，别再请求一次
                keep = reqEnd != 1;
                return new Probe(o.url, lengthOf(o.conn), false, o.code, keep ? o : null);
            }
            if (o.code == 416 && total > 0) {
                // 服务器嫌区间非法，但至少告诉了我们总长：当作不支持分段
                return new Probe(o.url, total, false, o.code, null);
            }
            throw new IOException("HTTP " + o.code);
        } finally {
            if (!keep) closeQuietly(o);
        }
    }

    /* ---------------- 单连接 ---------------- */

    private static Outcome single(Probe p, long total, File part, String ua, Progress cb, Cancel cancel,
                                  boolean resume) throws IOException {
        // 续传起点：单连接不预分配文件，长度就是已写字节。
        // 但要排除「上次分片留下的、已 setLength(total) 的花文件」——
        // 那种文件长度等于总长，直接当成下完就会拿到一份全零的包。
        long len = resume && part.exists() ? Math.max(0, part.length()) : 0;
        ResumeState st = resume && total > 0 ? ResumeState.load(part, total, 1) : null;
        // 账本存在但按「单连接」读不出来 → 那是分片留下的预分配文件，
        // 长度等于总长却全是洞，绝不能拿长度当进度
        boolean foreign = resume && ResumeState.exists(part) && st == null;
        long have = foreign ? 0 : len;
        if (total > 0 && len >= total && !foreign) {
            // 上次写完但没来得及改名：账本已清、长度已满，直接当成功
            cb.onBytes(total, total, 0, 1);
            ResumeState.clear(part);
            Outcome done = new Outcome();
            done.bytes = total;
            done.parts = 1;
            done.chunked = false;
            return done;
        }

        // 探针留下的整条流（非续传、从 0 开始）：直接读它，不再请求第二次。
        // codeload 上这一条尤其值钱 —— 源码 ZIP 是现打的，重新请求等于让它再生成一遍。
        Opened o = (p.reuse != null && have == 0)
                ? p.reuse
                : openAt(p.url, null, have > 0 ? have : -1, -1, ua, cancel);
        InputStream in = null;
        FileOutputStream fos = null;
        long got = 0;
        Meter meter = new Meter(have);
        try {
            if (o.code != 200 && o.code != 206) throw new IOException("HTTP " + o.code);
            if (o.code == 200) {
                // 线路不认 Range：只能从头写。已经下过的字节白费，但至少不会拼错文件
                have = 0;
                long declared = lengthOf(o.conn);
                if (declared > 0) total = declared;
            } else {
                long crTotal = ChunkPlan.totalFromContentRange(o.conn.getHeaderField("Content-Range"));
                if (crTotal > 0) total = crTotal;
            }

            in = new BufferedInputStream(o.conn.getInputStream(), BUF);
            fos = new FileOutputStream(part, have > 0);
            byte[] buf = new byte[BUF];
            int n;
            got = have;
            long lastEmit = 0;
            long lastSave = System.currentTimeMillis();
            try {
            while ((n = in.read(buf)) > 0) {
                if (cancel.cancelled() || ABORT.get()) throw new Cancelled();
                touch();
                fos.write(buf, 0, n);
                got += n;
                long now = System.currentTimeMillis();
                if (now - lastEmit >= 200) {
                    cb.onBytes(got, total, meter.tick(got), 1);
                    lastEmit = now;
                }
                // 每 2 秒把进度落一次账本：进程被杀也只丢最后两秒
                if (total > 0 && now - lastSave >= 2000) {
                    saveResume(part, total, 1, new long[] {Math.min(got, total)});
                    lastSave = now;
                }
            }
            } catch (java.net.SocketTimeoutException te) {
                STALLED.set(true);
                throw te;
            }
            fos.flush();
            if (got <= 0) throw new IOException("下载到 0 字节");
            if (total > 0 && got != total) {
                // 少了一截：保留 part，下次从 got 续
                throw new IOException("只下到 " + got + " / " + total + " 字节");
            }
            ResumeState.clear(part);
            cb.onBytes(got, total, meter.tick(got), 1);
            Outcome r = new Outcome();
            r.bytes = got;
            r.parts = 1;
            r.chunked = false;
            return r;
        } finally {
            closeQuietly(fos);
            closeQuietly(in);
            closeQuietly(o);
            // 中途取消/断网也把进度落一次账本：单连接虽然能靠文件长度续，
            // 但账本能告诉界面「上次下到多少」
            if (got > 0 && total > 0 && got < total) {
                saveResume(part, total, 1, new long[] {Math.min(got, total)});
            }
        }
    }

    /* ---------------- 分片 ---------------- */

    private static Outcome chunked(Probe p, long total, int parts, File part, String ua,
                                   Progress cb, Cancel cancel, boolean resume) throws IOException {
        final long[][] ranges = ChunkPlan.ranges(total, parts);
        final int n = ranges.length;
        ResumeState st = resume ? ResumeState.load(part, total, n) : null;
        long[] startPos = st != null ? ResumeState.copy(st.pos) : new long[n];
        if (startPos.length != n) startPos = new long[n];

        final AtomicLongArray wrote = new AtomicLongArray(n);
        long base = 0;
        for (int i = 0; i < n; i += 1) {
            long len = ranges[i][1] - ranges[i][0] + 1;
            long q = Math.max(0, Math.min(startPos[i], len));
            wrote.set(i, q);
            base += q;
        }
        final AtomicLong done = new AtomicLong(base);

        RandomAccessFile raf = null;
        FileChannel ch = null;
        ExecutorService pool = null;
        boolean complete = false;
        /* 探针留下的连接只喂给第一片，且只喂一次 */
        final Opened pre = p.reuse;
        final AtomicBoolean preTaken = new AtomicBoolean(false);
        try {
            raf = new RandomAccessFile(part, "rw");
            // 预分配：让「空间不够」在开始时就暴露，而不是下到 90% 才报错；
            // 也避免各片交替写把文件写成分散块。续传时长度已经是 total，
            // setLength 不会截断已写的数据。
            if (raf.length() != total) raf.setLength(total);
            ch = raf.getChannel();

            pool = Executors.newFixedThreadPool(n, new ThreadFactory() {
                private int seq = 0;

                @Override
                public synchronized Thread newThread(Runnable r) {
                    Thread t = new Thread(r, "ghx-part-" + (seq += 1));
                    t.setDaemon(true);
                    return t;
                }
            });

            final FileChannel fch = ch;
            final String fua = ua;
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < n; i += 1) {
                final int idx = i;
                final long from = ranges[i][0] + wrote.get(i);
                final long to = ranges[i][1];
                // 这片上次已经下完：不再建连
                if (from > to) continue;
                futures.add(pool.submit(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            // 第一片且从头开始：直接接着探针那条连接写，省一次握手
                            Opened borrowed = null;
                            if (idx == 0 && from == 0 && pre != null && preTaken.compareAndSet(false, true)) {
                                borrowed = pre;
                            }
                            pull(fch, p.url, from, to, idx, ranges[idx][0], wrote, done, fua, cancel, borrowed);
                        } catch (IOException e) {
                            throw new RuntimeException(e);
                        }
                    }
                }));
            }

            pool.shutdown();
            Meter meter = new Meter(base);
            long lastEmit = 0;
            long lastSave = System.currentTimeMillis();
            while (true) {
                boolean settled;
                try {
                    settled = pool.awaitTermination(150, TimeUnit.MILLISECONDS);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    pool.shutdownNow();
                    throw new IOException("下载被中断");
                }
                long now = System.currentTimeMillis();
                if (!settled) {
                    if (cancel.cancelled() || ABORT.get()) {
                        pool.shutdownNow();
                        abortAll();
                        throw new Cancelled();
                    }
                    // 看门狗判死：连接已经被它掐断，这里主动收摊，别等线程自己发现
                    if (STALLED.get()) {
                        pool.shutdownNow();
                        throw new IOException(stallText());
                    }
                    if (now - lastEmit >= 150) {
                        long d = Math.min(done.get(), total);
                        cb.onBytes(d, total, meter.tick(d), n);
                        lastEmit = now;
                    }
                    if (now - lastSave >= 2000) {
                        saveResume(part, total, n, wrote);
                        lastSave = now;
                    }
                    continue;
                }
                break;
            }
            // 收尾：把已完成的量补报一次，界面不会停在 97%
            for (Future<?> f : futures) {
                try {
                    f.get();
                } catch (ExecutionException ee) {
                    Throwable cause = ee.getCause();
                    if (cause instanceof RuntimeException && cause.getCause() instanceof IOException) {
                        throw (IOException) cause.getCause();
                    }
                    throw new IOException(cause == null ? "分片失败" : cause.toString());
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new IOException("下载被中断");
                }
            }

            long got = done.get();
            if (got != total) throw new Partial("只下到 " + got + " / " + total + " 字节", got);
            ch.truncate(total);
            ch.force(false);
            cb.onBytes(total, total, meter.tick(total), n);

            complete = true;
            ResumeState.clear(part);
            Outcome r = new Outcome();
            r.bytes = got;
            r.parts = n;
            r.chunked = true;
            return r;
        } finally {
            if (pool != null) pool.shutdownNow();
            // 探针那条连接没被第一片取走（取消、全部片已下完等）：关掉，别挂着
            if (pre != null && !preTaken.get()) closeQuietly(pre);
            closeQuietly(ch);
            closeQuietly(raf);
            // 没下完就记账本：取消、断网、进程被杀之后都能接着下。
            if (!complete) {
                long sum = 0;
                for (int i = 0; i < n; i += 1) sum += wrote.get(i);
                if (sum <= 0) {
                    // 一字节都没写：文件只是 setLength(total) 的空壳，
                    // 留着会被单连接误判成「已下完」，直接删掉
                    deleteQuietly(part);
                } else {
                    saveResume(part, total, n, wrote);
                }
            }
        }
    }

    /**
     * 拉一片。落盘用 positional write：多线程各自定位，不需要锁。
     *
     * @param pre 探针留下的连接，只有第一片的第一次尝试会传进来；用它就省掉一次
     *            TLS 握手。用完即关，后面的重试仍然自己建连。
     */
    private static void pull(FileChannel ch, String url, long from, long end, int idx, long partStart,
                             AtomicLongArray wrote, AtomicLong done, String ua, Cancel cancel, Opened pre)
            throws IOException {
        IOException last = null;
        long wroteNow = 0;
        for (int attempt = 1; attempt <= PART_ATTEMPTS; attempt += 1) {
            if (cancel.cancelled() || ABORT.get()) throw new Cancelled();
            Opened o = null;
            InputStream in = null;
            try {
                o = attempt == 1 && pre != null ? pre : openAt(url, null, from, end, ua, cancel);
                touch();
                if (o.code == 200) throw new Partial("线路不支持分段", done.get());
                if (o.code != 206) throw new IOException("HTTP " + o.code);

                long cs = ChunkPlan.startFromContentRange(o.conn.getHeaderField("Content-Range"));
                if (cs >= 0 && cs != from) throw new Partial("分段起点错位", done.get());

                in = new BufferedInputStream(o.conn.getInputStream(), BUF);
                byte[] buf = new byte[BUF];
                long pos = from;
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (cancel.cancelled() || ABORT.get()) throw new Cancelled();
                    touch();
                    /*
                     * 探针走的是开放式区间（bytes=0-），这条流可能一口气带着后面几片的字节。
                     * 只写这一片该有的部分，写满就收 —— 多出来的那片由它自己的连接再去取，
                     * 反正也不缺这点流量，缺的是「第一片立刻开始动」。
                     */
                    int put = (int) Math.min(n, end + 1 - pos);
                    if (put > 0) {
                        ByteBuffer bb = ByteBuffer.wrap(buf, 0, put);
                        while (bb.hasRemaining()) {
                            int written = ch.write(bb, pos);
                            if (written <= 0) throw new IOException("写入没有进展");
                            pos += written;
                        }
                        wroteNow += put;
                        done.addAndGet(put);
                        wrote.set(idx, pos - partStart);
                    }
                    if (pos > end) break;
                }
                if (pos != end + 1) {
                    throw new Partial("分段只收到 " + (pos - from) + " / " + (end - from + 1) + " 字节",
                            done.get());
                }
                return;
            } catch (Cancelled c) {
                throw c;
            } catch (Partial pf) {
                throw pf;
            } catch (IOException e) {
                // 读到一半长时间没数据：不是抖动，是这条路不说话了。重试同一片只会再等一轮
                if (e instanceof java.net.SocketTimeoutException) STALLED.set(true);
                if (STALLED.get()) throw e;
                last = e;
                // 重试会从 from 重新写，先把这一轮记进 done 的字节退回去，
                // 否则第二遍会让进度条冲过 100%、末了校验必然失败。
                if (wroteNow > 0) {
                    done.addAndGet(-wroteNow);
                    wrote.set(idx, from - partStart);
                    wroteNow = 0;
                }
            } finally {
                closeQuietly(in);
                closeQuietly(o);
            }
        }
        throw last == null ? new IOException("分段失败") : last;
    }

    /** 把每片已写位置落成账本；一字节都没写就不留 */
    private static void saveResume(File part, long total, int parts, AtomicLongArray wrote) {
        if (total <= 0 || parts <= 0) return;
        long[] pos = new long[parts];
        long sum = 0;
        for (int i = 0; i < parts; i += 1) {
            pos[i] = wrote.get(i);
            sum += pos[i];
        }
        if (sum <= 0) return;
        new ResumeState(total, parts, pos, System.currentTimeMillis()).save(part);
    }

    private static void saveResume(File part, long total, int parts, long[] pos) {
        if (total <= 0 || parts <= 0 || pos == null) return;
        long sum = 0;
        for (long p : pos) sum += p;
        if (sum <= 0) return;
        new ResumeState(total, parts, ResumeState.copy(pos), System.currentTimeMillis()).save(part);
    }

    /* ---------------- 连接与工具 ---------------- */

    private static final class Opened {
        final HttpURLConnection conn;
        final String url;
        final int code;

        Opened(HttpURLConnection conn, String url, int code) {
            this.conn = conn;
            this.url = url;
            this.code = code;
        }
    }

    /**
     * 建连并手动跟随重定向。
     *
     * `start < 0` 表示不带 Range。重定向之后不再带调用方的 header（Authorization
     * 不该被带到签名地址那个域上），但 Range 每一跳都要重设。
     *
     * 超时 30 / 60 秒（{@link #CONNECT_MS} / {@link #READ_MS}）：只用来兜
     * 「接了 TCP 却不回话」。慢但一直在动的连接每次都很快返回，碰不到这两个值。
     * 整线路的兜底是 {@link #startWatchdog}。
     */
    private static Opened openAt(String url, Map<String, String> headers, long start, long end,
                                 String ua, Cancel cancel) throws IOException {
        String at = url;
        /*
         * 一次请求（含重定向的每一跳）的总预算。
         *
         * 不设这个预算的话，每一跳都各自有建连 + 读超时 —— 一条连环 302 到死
         * 地址的线路能把人晾很久。这里的预算就是整条线路「多久没字节算死」。
         */
        long deadline = System.currentTimeMillis() + Math.max(3_000, STALL_MS);
        // 读超时不再跟判死窗口绑定：窗口是「整条线路多久没字节」，读超时是
        // 「这次 read 等多久」。前者宽（60 秒），后者也不该比它更严格。
        int readMs = (int) Math.max(3_000, Math.min(READ_MS, STALL_MS));
        int connMs = (int) Math.max(3_000, Math.min(CONNECT_MS, STALL_MS));
        for (int hop = 0; hop <= MAX_HOPS; hop += 1) {
            if (cancel != null && cancel.cancelled()) throw new Cancelled();
            long left = deadline - System.currentTimeMillis();
            if (left <= 0) throw new IOException(stallText());
            HttpURLConnection c = (HttpURLConnection) new URL(at).openConnection();
            LIVE.add(c);
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout((int) Math.min(connMs, left));
                c.setReadTimeout((int) Math.min(readMs, left));
                c.setRequestProperty("User-Agent", ua);
                c.setRequestProperty("Accept", "*/*");
                // 必须显式关掉压缩：否则 Range 按压缩后字节算、写入按解压后字节算
                c.setRequestProperty("Accept-Encoding", "identity");
                if (start >= 0) {
                    c.setRequestProperty("Range", "bytes=" + start + "-" + (end >= 0 ? end : ""));
                }
                if (hop == 0 && headers != null) {
                    for (Map.Entry<String, String> e : headers.entrySet()) {
                        c.setRequestProperty(e.getKey(), e.getValue());
                    }
                }
                int code = c.getResponseCode();
                // 拿到响应头就算有来有往，重定向链再长也不该被看门狗误杀
                touch();
                if (isRedirect(code)) {
                    String loc = c.getHeaderField("Location");
                    if (loc == null || loc.trim().isEmpty()) {
                        throw new IOException("HTTP " + code + " 没有 Location");
                    }
                    at = new URL(new URL(at), loc).toString();
                    LIVE.remove(c);
                    try {
                        c.disconnect();
                    } catch (Exception ignored) {
                        // 已经要换下一跳了
                    }
                    continue;
                }
                return new Opened(c, at, code);
            } catch (IOException e) {
                LIVE.remove(c);
                try {
                    c.disconnect();
                } catch (Exception ignored) {
                    // 建连就失败了，断开也算尽力
                }
                throw e;
            }
        }
        throw new IOException("重定向次数过多");
    }

    private static boolean isRedirect(int code) {
        return code == 301 || code == 302 || code == 303 || code == 307 || code == 308;
    }

    private static long lengthOf(HttpURLConnection c) {
        String raw = c.getHeaderField("Content-Length");
        if (raw == null) return -1L;
        try {
            long v = Long.parseLong(raw.trim());
            return v > 0 ? v : -1L;
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    private static void closeQuietly(Opened o) {
        if (o == null) return;
        LIVE.remove(o.conn);
        try {
            o.conn.disconnect();
        } catch (Exception ignored) {
            // 收尾失败不覆盖主异常
        }
    }

    private static void closeQuietly(java.io.Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
            // 同上
        }
    }

    private static void deleteQuietly(File f) {
        if (f != null && f.exists()) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    /** 速度表：按两次采样之间的增量算，和界面上的 KB/s 同一口径 */
    private static final class Meter {
        private long lastBytes;
        private long lastAt = System.currentTimeMillis();

        Meter() {}

        /** 续传时从已有字节起算，第一帧速度才不会虚高 */
        Meter(long start) {
            this.lastBytes = Math.max(0, start);
        }

        double tick(long done) {
            long now = System.currentTimeMillis();
            long dt = Math.max(1, now - lastAt);
            double kb = (done - lastBytes) / 1024.0;
            lastBytes = done;
            lastAt = now;
            return Math.round(kb / (dt / 1000.0) * 10) / 10.0;
        }
    }
}

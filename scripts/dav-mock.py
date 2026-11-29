#!/usr/bin/env python3
"""最小 WebDAV 服务，给验收脚本用（坚果云那套方法的子集）。

不是产品代码，只在 verify-dav.py / verify-desktop.py 里被拉起：
PROPFIND(Depth 0/1) / PUT / GET / DELETE / MKCOL / OPTIONS + Basic 认证 + CORS。

支持：PROPFIND(Depth 0/1) / PUT / GET / DELETE / MKCOL / OPTIONS，
Basic 认证，CORS 头齐全（模拟「服务器愿意放行」的少数情况）。
存盘目录 /tmp/dav-root，账号 test@example.com / app-pass。
"""
import base64
import json
import os
import re
import shutil
import sys
from email.utils import formatdate
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

ROOT = '/tmp/dav-root'
USER = 'test@example.com'
PASS = 'app-pass'
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 4180
# verify-desktop 要一个已存在的目录；verify-dav 故意不建，好走 MKCOL 那条兜底
WITH_DIR = '--with-dir' in sys.argv


def dav_xml(files, dirs):
    parts = []
    for d in dirs:
        parts.append(
            f'<d:response><d:href>{d}</d:href><d:propstat><d:prop>'
            f'<d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>'
        )
    for path, size, mtime in files:
        parts.append(
            f'<d:response><d:href>{path}</d:href><d:propstat><d:prop>'
            f'<d:getcontentlength>{size}</d:getcontentlength>'
            f'<d:getlastmodified>{formatdate(mtime, usegmt=True)}</d:getlastmodified>'
            f'<d:resourcetype/></d:prop></d:propstat></d:response>'
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<d:multistatus xmlns:d="DAV:">' + ''.join(parts) + '</d:multistatus>'
    )


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a):  # 安静点，脚本里自己打印
        pass

    # ── 认证与 CORS ──
    def auth_ok(self):
        raw = self.headers.get('Authorization', '')
        if not raw.startswith('Basic '):
            return False
        try:
            got = base64.b64decode(raw[6:]).decode()
        except Exception:
            return False
        return got == f'{USER}:{PASS}'

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'PROPFIND, PUT, GET, DELETE, MKCOL, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'authorization, content-type, depth')
        self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Access-Control-Expose-Headers', 'etag, last-modified, content-length')

    def reply(self, status, body=b'', ctype='text/plain; charset=utf-8', extra=None):
        self.send_response(status)
        self.cors()
        if body:
            self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def local(self):
        """/dav/xxx → (/tmp/dav-root/dav/xxx, '/dav/xxx')；越界返回 None"""
        path = unquote(urlparse(self.path).path)
        if not path.startswith('/dav'):
            return None
        rel = path[4:].lstrip('/')
        base = os.path.join(ROOT, 'dav')
        full = os.path.normpath(os.path.join(base, rel))
        if full != base and not full.startswith(base + os.sep):
            return None
        href = '/dav/' + rel
        if os.path.isdir(full) and not href.endswith('/'):
            href += '/'
        return full, href

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_PROPFIND(self):
        if not self.auth_ok():
            return self.reply(401, b'auth required', extra={'WWW-Authenticate': 'Basic realm="dav"'})
        got = self.local()
        if got is None:
            return self.reply(404)
        full, href = got
        depth = self.headers.get('Depth', '0')
        if not os.path.isdir(full):
            return self.reply(404, b'no such collection')
        href_dir = href
        dirs, files = [], []
        if depth != '0':
            for name in sorted(os.listdir(full)):
                p = os.path.join(full, name)
                if os.path.isdir(p):
                    continue
                st = os.stat(p)
                files.append((f'{href_dir}{name}', st.st_size, st.st_mtime))
        body = dav_xml(files, []).encode()
        self.reply(207, body, 'application/xml; charset=utf-8')

    def do_PUT(self):
        if not self.auth_ok():
            return self.reply(401, b'auth required', extra={'WWW-Authenticate': 'Basic realm="dav"'})
        got = self.local()
        if got is None:
            return self.reply(404)
        full, href = got
        if not os.path.isdir(os.path.dirname(full)):
            return self.reply(409, b'parent missing')
        length = int(self.headers.get('Content-Length', '0'))
        data = self.rfile.read(length) if length else b''
        existed = os.path.exists(full)
        with open(full, 'wb') as f:
            f.write(data)
        self.reply(204 if existed else 201)

    def do_GET(self):
        if not self.auth_ok():
            return self.reply(401, b'auth required', extra={'WWW-Authenticate': 'Basic realm="dav"'})
        full = self.local()
        got = self.local()
        if got is None or not os.path.isfile(got[0]):
            return self.reply(404, b'not found')
        full, _href = got
        with open(full, 'rb') as f:
            data = f.read()
        self.reply(200, data, 'application/json; charset=utf-8')

    def do_DELETE(self):
        if not self.auth_ok():
            return self.reply(401, b'auth required', extra={'WWW-Authenticate': 'Basic realm="dav"'})
        full = self.local()
        got = self.local()
        if got is None or not os.path.exists(got[0]):
            return self.reply(404, b'not found')
        full, _href = got
        os.remove(full)
        self.reply(204)

    def do_MKCOL(self):
        if not self.auth_ok():
            return self.reply(401, b'auth required', extra={'WWW-Authenticate': 'Basic realm="dav"'})
        got = self.local()
        if got is None:
            return self.reply(404)
        full, href = got
        if os.path.isdir(full):
            return self.reply(405, b'already exists')
        try:
            os.makedirs(full, exist_ok=True)
        except Exception:
            return self.reply(409)
        self.reply(201)


if __name__ == '__main__':
    shutil.rmtree(ROOT, ignore_errors=True)
    os.makedirs(os.path.join(ROOT, 'dav'), exist_ok=True)
    if WITH_DIR:
        os.makedirs(os.path.join(ROOT, 'dav', 'ghx'), exist_ok=True)
    print(f'dav mock on :{PORT} root={ROOT}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()

import { describe, expect, it } from 'vitest'
import { humanError } from '../native-download'

/**
 * 原生异常的翻译。
 *
 * 这些短句是用户在下载失败时唯一能看到的线索，每一条都对应一次真实现场：
 * 401 是镜像要求先在浏览器授权、`没有任何数据` 是看门狗判死、ENOSPC 是存储满了。
 * 映射写错不会报错，只会让用户面对一句「下载失败」不知道下一步做什么。
 */
describe('humanError', () => {
  it('看门狗判死原样透传（它本身就是一句人话）', () => {
    expect(humanError(new Error('线路 12 秒没有任何数据'))).toBe('线路 12 秒没有任何数据')
  })

  it('401 说清楚是「要先去浏览器授权」', () => {
    expect(humanError(new Error('HTTP 401'))).toBe('线路要求授权（HTTP 401），先在浏览器里打开一次该站')
  })

  it('403 与其它状态码分开说', () => {
    expect(humanError(new Error('HTTP 403'))).toBe('线路拒绝了这次请求（HTTP 403）')
    expect(humanError(new Error('HTTP 502'))).toBe('线路返回 502')
  })

  it('存储与权限各给一句', () => {
    expect(humanError(new Error('java.io.IOException: ENOSPC'))).toBe('手机存储空间不足')
    expect(humanError(new Error('EACCES: permission denied'))).toBe('没有写入文件的权限')
  })

  it('域名解析不了说「连不上」，不甩英文', () => {
    expect(humanError(new Error('Unable to resolve host "x": No address associated'))).toBe('线路连不上')
  })

  it('超时与空白输入都有兜底', () => {
    expect(humanError(new Error('read timed out'))).toBe('下载超时')
    expect(humanError(new Error(''))).toBe('下载失败')
    expect(humanError(null)).toBe('下载失败')
  })
})

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { Transform } from 'node:stream'
import { createMediaServer } from './dlnaMediaServer.js'

// Container demuxers, which don't open other addresses, unlike playlist and manifest ones
const MEDIA_DEMUXERS = 'mov,matroska,mp3,aac,ogg,flac,wav'
// FFmpeg's header for two tracks is a few kilobytes.
const MAX_HEADER_BYTES = 1024 * 1024

function * boxes(bytes, start, end) {
  for (let offset = start; offset + 8 <= end;) {
    const size = bytes.readUInt32BE(offset)
    if (size < 8 || offset + size > end) return
    yield { type: bytes.toString('latin1', offset + 4, offset + 8), start: offset, end: offset + size }
    offset += size
  }
}

/**
 * The end of the `moov` box that FFmpeg writes after `ftyp`, -1 while more
 * bytes are needed, or 0 when the output does not start with that header.
 * @param {Buffer} bytes
 */
function findMp4HeaderEnd(bytes) {
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    if (size < 8 || !['ftyp', 'moov'].includes(type)) return 0
    if (offset + size > bytes.length) return -1
    if (type === 'moov') return offset + size
    offset += size
  }
  return -1
}

/**
 * Writes the presentation's duration into the header, which a streamed
 * fragmented MP4 leaves at 0. Renderers otherwise show the length of the
 * fragments they have received as the video's length: FFmpeg-based ones, such
 * as Kodi, read it from the track headers, and GStreamer-based ones from `mehd`.
 * @param {Buffer} header a complete `ftyp` and `moov`
 * @param {number} seconds
 * @returns {Buffer}
 */
function setMp4HeaderDuration(header, seconds) {
  const bytes = Buffer.from(header)
  const field = (box, offset, size) => box.start + offset + size <= box.end
  const version = box => field(box, 8, 1) ? bytes[box.start + 8] : -1
  const timescale = box => {
    const offset = version(box) === 1 ? 28 : 20
    return [0, 1].includes(version(box)) && field(box, offset, 4) ? bytes.readUInt32BE(box.start + offset) : 0
  }
  const write = (box, scale, [offset, longOffset]) => {
    const value = Math.round(seconds * scale)
    // A duration that does not fit stays unknown.
    if (!Number.isSafeInteger(value)) return
    if (version(box) === 1 && field(box, longOffset, 8)) bytes.writeBigUInt64BE(BigInt(value), box.start + longOffset)
    // 0xffffffff means an unknown duration.
    else if (version(box) === 0 && value < 0xffffffff && field(box, offset, 4)) bytes.writeUInt32BE(value, box.start + offset)
  }
  const moov = [...boxes(bytes, 0, bytes.length)].find(box => box.type === 'moov')
  if (!moov) return bytes
  let movieScale = 0
  let mvex = null
  for (const box of boxes(bytes, moov.start + 8, moov.end)) {
    if (box.type === 'mvhd' && (movieScale = timescale(box))) write(box, movieScale, [24, 32])
    if (box.type === 'mvex') mvex = box
    if (box.type !== 'trak') continue
    for (const part of boxes(bytes, box.start + 8, box.end)) {
      if (part.type === 'tkhd' && movieScale) write(part, movieScale, [28, 36])
      if (part.type !== 'mdia') continue
      for (const media of boxes(bytes, part.start + 8, part.end)) {
        if (media.type === 'mdhd' && timescale(media)) write(media, timescale(media), [24, 32])
      }
    }
  }
  if (!mvex || !movieScale || !Number.isSafeInteger(Math.round(seconds * movieScale))) return bytes
  const mehd = [...boxes(bytes, mvex.start + 8, mvex.end)].find(box => box.type === 'mehd')
  if (mehd) {
    write(mehd, movieScale, [12, 12])
    return bytes
  }
  const added = Buffer.alloc(20)
  added.writeUInt32BE(20)
  added.write('mehd', 4, 'latin1')
  added[8] = 1
  added.writeBigUInt64BE(BigInt(Math.round(seconds * movieScale)), 12)
  const result = Buffer.concat([bytes.subarray(0, mvex.start + 8), added, bytes.subarray(mvex.start + 8)])
  for (const box of [moov, mvex]) result.writeUInt32BE(box.end - box.start + added.length, box.start)
  return result
}

/** Sets the duration in FFmpeg's header, then passes the fragments through unchanged. */
function createHeaderDuration(seconds) {
  let header = Buffer.alloc(0)
  return new Transform({
    transform(chunk, _, callback) {
      if (!header) { callback(null, chunk); return }
      header = Buffer.concat([header, chunk])
      const end = findMp4HeaderEnd(header)
      if (end === -1 && header.length < MAX_HEADER_BYTES) { callback(); return }
      const bytes = end > 0 ? Buffer.concat([setMp4HeaderDuration(header.subarray(0, end), seconds), header.subarray(end)]) : header
      header = null
      callback(null, bytes)
    },
    flush(callback) { callback(null, header?.length ? header : undefined) }
  })
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
}

/** FFmpeg reads through local relays so credentials stay scoped to each source. */
export async function createMuxedMediaServer(videoUrl, audioUrl, address, token, options) {
  const video = createMediaServer(videoUrl, '127.0.0.1', token, options.getHeaders, options.resolveAddresses, options.resolveProxy)
  const audio = createMediaServer(audioUrl, '127.0.0.1', token, options.getHeaders, options.resolveAddresses, options.resolveProxy)
  const sources = [video, audio]
  const processes = new Set()
  const close = () => {
    for (const process of processes) process.kill('SIGKILL')
    for (const source of sources) {
      source.closeAllConnections()
      source.close()
    }
  }
  try {
    await Promise.all(sources.map(listen))
  } catch (error) {
    close()
    throw error
  }
  const urls = sources.map(source => `http://127.0.0.1:${source.address().port}/${token}/video.mp4`)
  const server = createServer((request, response) => {
    if (request.url !== `/${token}/video.mp4` || !['GET', 'HEAD'].includes(request.method) ||
        request.socket.remoteAddress?.replace(/^::ffff:/, '') !== address) {
      response.writeHead(404).end()
      return
    }
    // An in-progress fragmented MP4 has no stable byte offsets or final size.
    if (request.headers.range && !/^bytes=0-$/.test(request.headers.range)) {
      response.writeHead(416, { 'accept-ranges': 'none' }).end()
      return
    }
    const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'none', 'transfermode.dlna.org': 'Streaming' }
    if (request.method === 'HEAD') {
      response.writeHead(200, headers).end()
      return
    }
    if (processes.size >= 2) {
      response.writeHead(503).end()
      return
    }
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error']
    for (const url of urls) {
      if (options.startSeconds > 0) args.push('-ss', String(options.startSeconds))
      // A source that serves a DASH or HLS manifest would otherwise make FFmpeg
      // fetch the addresses in it itself, past the relay's address checks.
      args.push('-protocol_whitelist', 'http,tcp', '-format_whitelist', MEDIA_DEMUXERS, '-i', url)
    }
    args.push('-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags',
      '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1')
    const process = spawn(options.ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    processes.add(process)
    let timeout
    const watchOutput = () => {
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        if (!response.destroyed) server.muxFailed = true
        process.kill('SIGKILL')
      }, 15_000)
    }
    watchOutput()
    process.stdout.on('data', watchOutput)
    // A paused TV can stop draining its socket. Only time out while output can flow.
    process.stdout.on('pause', () => clearTimeout(timeout))
    process.stdout.on('resume', watchOutput)
    process.stdout.once('data', () => {
      response.writeHead(200, headers)
    })
    // The output begins at the start position.
    const remainingSeconds = options.durationSeconds - (options.startSeconds > 0 ? options.startSeconds : 0)
    const output = remainingSeconds > 0 ? process.stdout.pipe(createHeaderDuration(remainingSeconds)) : process.stdout
    output.pipe(response, { end: false })
    process.on('error', () => {
      if (!response.destroyed) server.muxFailed = true
      clearTimeout(timeout)
      processes.delete(process)
      if (!response.headersSent) response.writeHead(502).end()
      else response.destroy()
    })
    process.on('close', code => {
      clearTimeout(timeout)
      processes.delete(process)
      if (code === 0 && response.headersSent) {
        if (output.readableEnded) response.end()
        else output.once('end', () => response.end())
      } else {
        if (!response.destroyed) server.muxFailed = true
        if (!response.headersSent) response.writeHead(502).end()
        else response.destroy()
      }
    })
    response.on('close', () => {
      clearTimeout(timeout)
      process.kill('SIGKILL')
      // A paused stream would keep the process from closing and freeing its slot.
      output.destroy()
      process.stdout.destroy()
    })
  })
  server.muxFailed = false
  server.on('close', close)
  return server
}

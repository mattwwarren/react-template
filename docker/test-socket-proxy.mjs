import http from 'node:http'

const upstreamPort = Number(process.env.UPSTREAM_PORT)
const pollSid = process.env.POLL_SID ?? ''
const upgradeSid = process.env.UPGRADE_SID ?? ''
const controlPath = process.env.CONTROL_PATH ?? ''
const apiMarker = process.env.API_MARKER ?? ''
const markerPattern = /^[A-Za-z0-9_-]{1,100}$/
const failures = []
const ownedSockets = new Set()
const cookie = 'socket-probe=synthetic'
const pollTarget = `/ws/socket.io/?EIO=4&transport=polling&sid=${pollSid}`
const upgradeTarget = `/ws/socket.io/?EIO=4&transport=websocket&sid=${upgradeSid}`
const apiTarget = `/socket-proxy-${apiMarker}`

if (
  !Number.isInteger(upstreamPort) ||
  upstreamPort < 1 ||
  upstreamPort > 65535 ||
  !markerPattern.test(pollSid) ||
  !markerPattern.test(upgradeSid) ||
  !/^\/[A-Za-z0-9_-]{1,100}$/.test(controlPath) ||
  !markerPattern.test(apiMarker)
) {
  console.error('Socket proxy probe configuration is invalid')
  process.exit(2)
}

function snapshot(request) {
  return {
    method: request.method,
    url: request.url,
    headers: request.headers,
  }
}

function fail(message) {
  failures.push(message)
}

const upstream = http.createServer((request, response) => {
  const observation = snapshot(request)
  if (request.url === pollTarget) {
    pollingObservation = observation
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('POLL_UPSTREAM_MARKER')
    return
  }
  if (request.url === apiTarget) {
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('API_UPSTREAM_MARKER')
    return
  }
  response.writeHead(404, { 'content-type': 'text/plain' })
  response.end('UNEXPECTED_UPSTREAM_REQUEST')
})

let pollingObservation
let upgradeObservation
upstream.on('connection', (socket) => {
  ownedSockets.add(socket)
  socket.on('close', () => ownedSockets.delete(socket))
})
upstream.on('upgrade', (request, socket, head) => {
  upgradeObservation = snapshot(request)
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'
  )
  if (head.length > 0) socket.unshift(head)
  socket.once('data', (payload) => {
    if (payload.toString() !== 'socket-probe-roundtrip') {
      fail('WebSocket tunnel changed the client payload')
      socket.destroy()
      return
    }
    socket.end('socket-probe-ack:socket-probe-roundtrip')
  })
})

async function listen() {
  await new Promise((resolve, reject) => {
    upstream.once('error', reject)
    upstream.listen(upstreamPort, resolve)
  })
}

function request(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const clientRequest = http.request(
      {
        host: '127.0.0.1',
        port: 8080,
        path,
        method: 'GET',
        headers,
        agent: false,
        timeout: 3000,
      },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            contentType: String(response.headers['content-type'] ?? ''),
            body: Buffer.concat(chunks).toString(),
          })
        )
      }
    )
    clientRequest.once('timeout', () => clientRequest.destroy(new Error('request timeout')))
    clientRequest.once('error', reject)
    clientRequest.end()
  })
}

async function checkPolling() {
  let response
  try {
    response = await request(pollTarget, { Cookie: cookie })
  } catch {
    fail('Polling request did not complete')
    return
  }
  if (response.body !== 'POLL_UPSTREAM_MARKER') {
    fail(
      response.contentType.includes('text/html')
        ? `Polling reached the SPA fallback instead of the upstream (HTTP ${response.status})`
        : `Polling did not return the upstream marker (HTTP ${response.status})`
    )
  }
  if (!pollingObservation) {
    fail('Polling request did not reach the configured upstream')
    return
  }
  if (pollingObservation.method !== 'GET' || pollingObservation.url !== pollTarget) {
    fail('Polling path or query did not reach the upstream unchanged')
  }
  if (pollingObservation.headers.cookie !== cookie)
    fail('Polling cookie did not reach the upstream')
  if (pollingObservation.headers.upgrade) fail('Polling unexpectedly requested an upgrade')
  if (
    String(pollingObservation.headers.connection ?? '')
      .toLowerCase()
      .includes('upgrade')
  ) {
    fail('Polling unexpectedly carried an upgrade connection header')
  }
  if (pollingObservation.headers.host !== '127.0.0.1:8080') {
    fail('Polling Host header did not retain the public port')
  }
  if (!pollingObservation.headers['x-real-ip']) fail('Polling X-Real-IP header was missing')
  if (!pollingObservation.headers['x-forwarded-for']) {
    fail('Polling X-Forwarded-For header was missing')
  }
  if (pollingObservation.headers['x-forwarded-proto'] !== 'http') {
    fail('Polling X-Forwarded-Proto header was incorrect')
  }
}

async function checkUpgrade() {
  const payload = 'socket-probe-roundtrip'
  const acknowledgement = 'socket-probe-ack:socket-probe-roundtrip'
  const roundTrip = await new Promise((resolve) => {
    let settled = false
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const clientRequest = http.request({
      host: '127.0.0.1',
      port: 8080,
      path: upgradeTarget,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version': '13',
        Cookie: cookie,
      },
      agent: false,
      timeout: 3000,
    })
    const timer = setTimeout(() => {
      fail('WebSocket upgrade or tunnel timed out')
      clientRequest.destroy()
      finish(false)
    }, 3500)
    clientRequest.once('upgrade', (response, socket, head) => {
      if (response.statusCode !== 101) {
        fail(`WebSocket upgrade returned HTTP ${response.statusCode ?? 0}`)
        socket.destroy()
        finish(false)
        return
      }
      let received = head.toString()
      socket.on('data', (chunk) => {
        received += chunk.toString()
        if (received.includes(acknowledgement)) {
          socket.end()
          finish(received.includes(acknowledgement))
        }
      })
      socket.once('error', () => finish(false))
      socket.once('close', () => finish(false))
      socket.write(payload)
    })
    clientRequest.once('response', (response) => {
      const contentType = String(response.headers['content-type'] ?? '')
      fail(
        contentType.includes('text/html')
          ? `WebSocket route reached the SPA fallback (HTTP ${response.statusCode ?? 0})`
          : `WebSocket route did not upgrade (HTTP ${response.statusCode ?? 0})`
      )
      response.resume()
      response.once('end', () => finish(false))
    })
    clientRequest.once('timeout', () => clientRequest.destroy(new Error('request timeout')))
    clientRequest.once('error', () => {
      fail('WebSocket upgrade request did not complete')
      finish(false)
    })
    clientRequest.end()
  })
  if (!roundTrip) {
    fail('WebSocket tunnel did not complete a round trip')
    return
  }
  if (!upgradeObservation) {
    fail('WebSocket upgrade did not reach the configured upstream')
    return
  }
  if (upgradeObservation.method !== 'GET' || upgradeObservation.url !== upgradeTarget) {
    fail('WebSocket path or query did not reach the upstream unchanged')
  }
  if (upgradeObservation.headers.cookie !== cookie)
    fail('WebSocket cookie did not reach the upstream')
  if (String(upgradeObservation.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
    fail('WebSocket Upgrade header did not reach the upstream')
  }
  if (
    !String(upgradeObservation.headers.connection ?? '')
      .toLowerCase()
      .includes('upgrade')
  ) {
    fail('WebSocket Connection header did not request upgrade')
  }
  if (upgradeObservation.headers.host !== '127.0.0.1:8080') {
    fail('WebSocket Host header did not retain the public port')
  }
  if (!upgradeObservation.headers['x-real-ip']) fail('WebSocket X-Real-IP header was missing')
  if (!upgradeObservation.headers['x-forwarded-for']) {
    fail('WebSocket X-Forwarded-For header was missing')
  }
  if (upgradeObservation.headers['x-forwarded-proto'] !== 'http') {
    fail('WebSocket X-Forwarded-Proto header was incorrect')
  }
}

async function main() {
  await listen()
  await checkPolling()
  await checkUpgrade()

  const apiResponse = await request(`/api/socket-proxy-${apiMarker}`)
  if (apiResponse.body !== 'API_UPSTREAM_MARKER') {
    fail('Existing HTTP API proxy did not return the upstream marker')
  }

  const spaResponse = await request(controlPath)
  if (spaResponse.status !== 200 || !spaResponse.body.toLowerCase().includes('<!doctype html>')) {
    fail('SPA control request did not return the application HTML')
  }

  if (failures.length > 0) {
    for (const failure of failures) console.error(`Socket proxy probe: ${failure}`)
    process.exitCode = 1
    return
  }
  console.log('Socket proxy probe passed: polling, upgrade tunnel, API proxy and SPA control')
}

try {
  await main()
} catch {
  console.error('Socket proxy probe could not complete')
  process.exitCode = 1
} finally {
  for (const socket of ownedSockets) socket.destroy()
  if (upstream.listening) {
    await new Promise((resolve) => upstream.close(resolve))
  }
}

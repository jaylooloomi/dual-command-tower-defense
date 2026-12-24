type StartContext = { station: { ready: Promise<void> }; roomId: string; socket: object }

// A disposed station also resolves ready. Only the exact mount that was clicked may start.
export function startGate(current: () => StartContext | undefined, send: () => void, failed: () => void) {
  let pending: StartContext | undefined
  let sent: StartContext | undefined
  const sameRoom = (a: StartContext, b?: StartContext) => a.socket === b?.socket && a.roomId === b.roomId
  return async () => {
    const request = current()
    if (!request || sameRoom(request, sent) ||
        (sameRoom(request, pending) && request.station === pending.station)) return
    pending = request
    let warmed = false
    try {
      await request.station.ready
      warmed = true
    } catch {
      // A failed mount must be replaced before retrying.
    }
    if (pending !== request) return
    pending = undefined
    const now = current()
    if (!sameRoom(request, now) || request.station !== now.station) return
    if (!warmed) return failed()
    send()
    sent = request
  }
}

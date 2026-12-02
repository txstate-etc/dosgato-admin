const IDLE_MS = 1000

function randomHex (bytes: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Ties API requests to the user events that caused them, using W3C Trace Context and no
 * browser OpenTelemetry SDK.
 *
 * There is always one trace "in effect". Every request to the API carries a `traceparent`
 * header naming that trace, so the API's spans for the request join it. When `uiLog` records a
 * user event, it stamps the event with the trace in effect and then starts a fresh trace. So an
 * event's trace holds the requests sent between the previous event and this one: for a 'Success'
 * event logged after a mutation, that's the mutation and whatever the dialog loaded after it opened.
 * A trace also ends after a second of no API activity; see `startRequest`.
 *
 * The browser makes no spans of its own. Each request gets a random parent span id that is never
 * exported, so in a tracing UI the server spans appear under a missing root span; the trace id is
 * what links them.
 *
 * The sampled flag is always set. With the API's default sampler (parentbased_always_on) every
 * trace is recorded. If the API samples by ratio, it should use `traceidratio` rather than
 * `parentbased_traceidratio`, so the ratio still applies; it is decided on the trace id, so
 * every request in a trace gets the same answer.
 */
class TraceContext {
  protected traceId = randomHex(16)
  protected inflight = 0
  protected lastActivity = Date.now()

  /**
   * Call when sending a request to the API. Returns the value for its traceparent header,
   * and `end`, to call once the response is complete (or failed).
   *
   * A request sent after IDLE_MS with no request in flight starts a new trace, so background
   * requests while the user is idle (polling, etc) don't pile into one huge trace. Idle time
   * counts from the last send or completion, so a slow request and the requests that follow
   * from its response stay in the same trace.
   */
  startRequest () {
    const now = Date.now()
    if (this.inflight === 0 && now - this.lastActivity > IDLE_MS) this.traceId = randomHex(16)
    this.inflight += 1
    this.lastActivity = now
    let ended = false
    return {
      traceparent: `00-${this.traceId}-${randomHex(8)}-01`,
      end: () => {
        if (ended) return
        ended = true
        this.inflight -= 1
        this.lastActivity = Date.now()
      }
    }
  }

  /** Returns the trace id in effect and starts a new trace for requests sent after this. */
  rotate () {
    const traceId = this.traceId
    this.traceId = randomHex(16)
    return traceId
  }
}

export const traceContext = new TraceContext()

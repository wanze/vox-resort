import { refusalOf, type RequestFacts } from '../src/features/analytics/domain/admission';
import {
  dataPointOf,
  EVENTS_PATH,
  MAX_BODY_BYTES,
  readBatch,
  type EventBatch,
} from '../src/features/analytics/domain/analyticsEvent';
import { isBot, visitorOf } from '../src/features/analytics/domain/visitor';

interface Env {
  readonly EVENTS: AnalyticsEngineDataset;
  readonly EVENT_LIMIT: RateLimit;
}

const empty = (status: number): Response => new Response(null, { status });

const factsOf = (request: Request): RequestFacts => {
  const length = request.headers.get('Content-Length');
  const parsed = length === null ? null : Number(length);
  return {
    method: request.method,
    url: request.url,
    origin: request.headers.get('Origin'),
    fetchSite: request.headers.get('Sec-Fetch-Site'),
    // A header that is not a number is refused as too long rather than let past the cap.
    length: parsed === null ? null : Number.isFinite(parsed) ? parsed : Infinity,
  };
};

// Read chunk by chunk and given up past the cap, in bytes: Content-Length can be left out, and a
// body of multi-byte characters is longer than its string. Null for one too long or cut off.
async function bodyOf(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      // One stream's chunks come in order: there is nothing to read in parallel.
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        void reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
}

// A number is the status to answer with instead of a batch.
async function batchOf(request: Request): Promise<EventBatch | 400 | 413> {
  const body = await bodyOf(request);
  if (body === null) return 413;
  return readBatch(body) ?? 400;
}

async function collect(request: Request, env: Env): Promise<Response> {
  const refusal = refusalOf(factsOf(request));
  if (refusal !== null) return empty(refusal);
  // Answered as a success, so a crawler that runs the game has no reason to try again.
  const userAgent = request.headers.get('User-Agent') ?? '';
  if (isBot(userAgent)) return empty(204);
  const key = request.headers.get('CF-Connecting-IP') ?? '';
  if (!(await env.EVENT_LIMIT.limit({ key })).success) return empty(429);
  const batch = await batchOf(request);
  if (typeof batch === 'number') return empty(batch);
  const visitor = visitorOf(userAgent, request.cf?.country as string | undefined);
  for (const event of batch.events) {
    env.EVENTS.writeDataPoint(dataPointOf(batch.session, event, visitor));
  }
  return empty(204);
}

// Every other path is served from dist/ before the Worker is asked; what reaches here matched
// no asset.
export default {
  fetch(request, env) {
    if (new URL(request.url).pathname === EVENTS_PATH) return collect(request, env);
    return Promise.resolve(empty(404));
  },
} satisfies ExportedHandler<Env>;

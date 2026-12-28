import { config } from '../config.ts';
import { through } from '../gate.ts';

// The only file that talks to a model. It holds no key: the connector adds one on the way out.

export type Tool = { name: string; description: string; input: Record<string, unknown> };
export type ToolCall = { id: string; name: string; args: unknown };
export type Message =
  | { role: 'user'; text: string; picture?: Buffer }
  | { role: 'model'; text: string; calls: ToolCall[] }
  | { role: 'tool'; id: string; text: string };
export type Question = { job: 'read' | 'propose' | 'doubt' | 'small'; system?: string; messages: Message[]; tools?: Tool[]; max_tokens: number; signal?: AbortSignal };
export type Said = { text: string; calls: ToolCall[]; cost: number; seconds: number; model: string };
export type Ask = (question: Question) => Promise<Said>;

export class ModelFailed extends Error {}
// The account behind the connector has run dry or was closed. Asking again soon will not help.
export class NoCredit extends ModelFailed {}

function wire(m: Message) {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.id, content: m.text };
  if (m.role === 'model') return { role: 'assistant', content: m.text || null, ...(m.calls.length ? { tool_calls: m.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}) };
  const picture = m.picture && { type: 'image_url', image_url: { url: `data:image/${m.picture[0] === 0x89 ? 'png' : 'jpeg'};base64,${m.picture.toString('base64')}` } };
  return { role: 'user', content: picture ? [{ type: 'text', text: m.text }, picture] : m.text };
}

function argsOf(text: unknown): unknown {
  try {
    return JSON.parse(String(text || '{}'));
  } catch {
    return null;
  }
}

// A model may be named with how hard it should think, as in "maker/name low". Its thinking comes out of the same allowance as its words.
function chosen(name: string): { model: string; thinks: string | undefined } {
  const [model, thinks] = name.trim().split(/\s+/);
  return { model, thinks };
}

export function modelAt(base: string, models: Record<Question['job'], string>): Ask {
  return async ({ job, system, messages, tools, max_tokens, signal }) => {
    const { model, thinks } = chosen(models[job]);
    const started = Date.now();
    const limit = AbortSignal.timeout(config.model_seconds_per_call * 1000);
    const res = await through(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: signal ? AbortSignal.any([signal, limit]) : limit,
      body: JSON.stringify({
        model, usage: { include: true },
        max_tokens: thinks === 'none' ? max_tokens : max_tokens + config.model_tokens_to_think,
        ...(thinks ? { reasoning: thinks === 'none' ? { enabled: false } : { effort: thinks } } : {}),
        // Nobody on the way may keep his papers.
        provider: { data_collection: 'deny', sort: 'throughput' },
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(wire)],
        ...(tools ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input } })) } : {}),
      }),
    }, [429, 503]);
    if (!res.ok) throw new ([401, 402, 403].includes(res.status) ? NoCredit : ModelFailed)(`the model answered ${res.status}`);
    const body = (await res.json()) as any;
    const said = body?.choices?.[0]?.message;
    if (!said) throw new ModelFailed('the model gave no answer');
    return {
      text: typeof said.content === 'string' ? said.content : '',
      calls: (said.tool_calls ?? []).map((c: any) => ({ id: String(c.id), name: String(c.function?.name), args: argsOf(c.function?.arguments) })),
      // A call that will not say what it cost is counted as a dear one.
      cost: typeof body.usage?.cost === 'number' ? body.usage.cost : config.cost_when_not_told,
      seconds: (Date.now() - started) / 1000,
      model,
    };
  };
}

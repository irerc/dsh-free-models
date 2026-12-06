export const CONTEXT_RPC_NAMESPACE = 'opencode-bridge-context';
function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function validContextWrite(value) {
    return record(value) && Object.keys(value).length === 1 && Object.hasOwn(value, 'trimCompletedReasoning') && typeof value.trimCompletedReasoning === 'boolean';
}
/** Uses only DSH's volatile Config/settings API; never writes profile files itself. */
export class ContextPreferencesService {
    ctx;
    current;
    writes = Promise.resolve();
    constructor(ctx, current) {
        this.ctx = ctx;
        this.current = current;
    }
    currentTrim() { try {
        return this.current() === true;
    }
    catch {
        return false;
    } }
    descriptor() {
        const settings = this.ctx.get?.('settings');
        const editor = this.ctx.get?.('configEditor');
        const entries = editor?.entries();
        const entry = entries?.find(row => row.fiber === this.ctx.fiber);
        const ns = entry?.options.id;
        if (!settings || typeof ns !== 'string')
            return undefined;
        const descriptor = settings.describe({ redactSecrets: true }).find(row => row.ns === ns);
        return descriptor ? { settings, ns, descriptor } : undefined;
    }
    read() {
        const base = { trimCompletedReasoning: this.currentTrim(), writable: false };
        try {
            const found = this.descriptor();
            return found ? { ...base, writable: true, revision: found.descriptor.revision } : base;
        }
        catch {
            return base;
        }
    }
    write(payload) {
        if (!validContextWrite(payload))
            return Promise.reject(new TypeError('Expected only {trimCompletedReasoning:boolean}.'));
        const desired = payload.trimCompletedReasoning;
        const task = this.writes.then(async () => {
            const found = this.descriptor();
            if (!found)
                throw new Error('Live settings are unavailable for this plugin instance.');
            await found.settings.update(found.ns, { trimCompletedReasoning: desired }, found.descriptor.revision);
            // The volatile reference is updated by the official commit, not by this service.
            if (this.currentTrim() !== desired)
                throw new Error('Live setting was not applied.');
            return this.read();
        });
        this.writes = task.catch(() => { });
        return task;
    }
}
export function createContextPreferenceTool(service) {
    return {
        name: 'opencode_bridge_context',
        description: 'Read or change OpenCode Bridge reasoning-history preferences. Completed-turn trimming keeps the current tool chain and required reasoning_content fields; it does not delete local history or guarantee token savings.',
        parameters: { type: 'object', properties: {
                action: { type: 'string', enum: ['read', 'write'], description: 'Read preferences or save the supplied preference.' },
                trimCompletedReasoning: { type: 'boolean', description: 'Required for write: true trims only confirmed completed successful turns; false (default) retains all reasoning. Affects new requests.' },
            }, required: ['action'], additionalProperties: false },
        output: {
            schema: { type: 'object', properties: { trimCompletedReasoning: { type: 'boolean' }, writable: { type: 'boolean' }, revision: { type: 'number' } }, required: ['trimCompletedReasoning', 'writable'], additionalProperties: false },
            render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        execute: async (args) => {
            if (!record(args) || !Object.hasOwn(args, 'action'))
                throw new TypeError('Expected a context preference action.');
            if (args.action === 'read' && Object.keys(args).length === 1)
                return service.read();
            if (args.action === 'write' && Object.keys(args).length === 2 && Object.hasOwn(args, 'trimCompletedReasoning') && typeof args.trimCompletedReasoning === 'boolean')
                return service.write({ trimCompletedReasoning: args.trimCompletedReasoning });
            throw new TypeError('Expected read or write with trimCompletedReasoning.');
        },
    };
}
export function registerContextAccess(ctx, service) {
    const disposers = [];
    const settingsFiber = ctx.inject(['settings'], available => available.settings.configure({ auto: false }, ctx.fiber));
    disposers.push(() => settingsFiber.dispose?.());
    const connectionFiber = ctx.inject(['connection'], available => {
        const connection = available.connection;
        const routes = ['read', 'write'].map(endpoint => connection.fetch.register({
            path: `/api/${CONTEXT_RPC_NAMESPACE}/${endpoint}`, methods: ['POST'], requestBody: 'buffered',
            fetch: async (request) => {
                let envelope;
                try {
                    envelope = await request.json();
                }
                catch {
                    return new Response('invalid JSON', { status: 400 });
                }
                if (!record(envelope))
                    return new Response('invalid request', { status: 400 });
                const rpcId = typeof envelope.rpcId === 'string' ? envelope.rpcId : '';
                const reply = (result) => Response.json({ type: 'server-response', rpcId, result });
                const fail = (code, message) => reply({ ok: false, error: { code, message, details: {} } });
                if (!rpcId || rpcId.length > 200 || envelope.method !== `${CONTEXT_RPC_NAMESPACE}/${endpoint}`)
                    return fail('bad-request', 'Context request does not match its endpoint.');
                if (endpoint === 'read' && envelope.payload !== undefined && (!record(envelope.payload) || Object.keys(envelope.payload).length > 0))
                    return fail('bad-request', 'Read takes no preference fields.');
                if (endpoint === 'write' && !validContextWrite(envelope.payload))
                    return fail('bad-request', 'Expected only {trimCompletedReasoning:boolean}.');
                try {
                    const value = endpoint === 'read' ? service.read() : await service.write(envelope.payload);
                    return reply({ ok: true, value });
                }
                catch (error) {
                    return fail(error?.code === 'SETTINGS_CONFLICT' ? 'conflict' : 'unavailable', 'Preference could not be saved. Refresh and try again.');
                }
            },
        }));
        return () => { for (const dispose of routes)
            void dispose(); };
    });
    disposers.push(() => connectionFiber.dispose?.());
    try {
        const tools = ctx.get?.('tools');
        if (tools)
            disposers.push(tools.register(createContextPreferenceTool(service)));
    }
    catch { /* The optional agent tool cannot disable model calls or the UI. */ }
    return () => { for (const dispose of disposers)
        void dispose(); };
}

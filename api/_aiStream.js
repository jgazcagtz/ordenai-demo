const MAX_EVENT_BYTES = 64 * 1024;
const MAX_BUFFER_BYTES = 128 * 1024;
const MAX_CONTENT_CHUNK_BYTES = 16 * 1024;
const MAX_TOTAL_CONTENT_BYTES = 128 * 1024;
const MAX_TOOL_CALLS = 20;
const MAX_TOOL_ARGUMENT_CHUNK_BYTES = 16 * 1024;
const MAX_TOTAL_TOOL_ARGUMENT_BYTES = 32 * 1024;
const MAX_TOOL_ID_LENGTH = 200;
const MAX_TOOL_NAME_LENGTH = 128;
const MAX_OUTPUT_EVENTS = 4_096;
const MAX_OUTPUT_BYTES = 512 * 1024;

function byteLength(value) {
    return Buffer.byteLength(String(value || ''), 'utf8');
}

function boundedString(value, maxBytes) {
    if (typeof value !== 'string' || byteLength(value) > maxBytes) return null;
    return value;
}

function safeToolCall(raw, argumentBytes) {
    if (!raw || typeof raw !== 'object') return null;
    const index = Number(raw.index);
    if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_TOOL_CALLS) {
        return null;
    }

    const sanitized = { index };
    const id = boundedString(raw.id, MAX_TOOL_ID_LENGTH);
    if (id) sanitized.id = id;

    const fn = raw.function;
    if (fn && typeof fn === 'object') {
        const safeFunction = {};
        const name = boundedString(fn.name, MAX_TOOL_NAME_LENGTH);
        if (name && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
            safeFunction.name = name;
        }
        const args = boundedString(
            fn.arguments,
            MAX_TOOL_ARGUMENT_CHUNK_BYTES
        );
        if (args !== null) {
            const used = argumentBytes.get(index) || 0;
            const next = used + byteLength(args);
            if (next <= MAX_TOTAL_TOOL_ARGUMENT_BYTES) {
                safeFunction.arguments = args;
                argumentBytes.set(index, next);
            }
        }
        if (Object.keys(safeFunction).length) {
            sanitized.function = safeFunction;
        }
    }

    return Object.keys(sanitized).length > 1 ? sanitized : null;
}

function eventDelimiter(buffer) {
    const lf = buffer.indexOf('\n\n');
    const crlf = buffer.indexOf('\r\n\r\n');
    if (lf < 0) return crlf < 0 ? null : { index: crlf, length: 4 };
    if (crlf < 0 || lf < crlf) return { index: lf, length: 2 };
    return { index: crlf, length: 4 };
}

function eventData(event) {
    return event
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n')
        .trim();
}

export function createSanitizedSseParser(onOutput) {
    let buffer = '';
    let droppingOversizedEvent = false;
    let done = false;
    let totalContentBytes = 0;
    let outputEvents = 0;
    let outputBytes = 0;
    const argumentBytes = new Map();

    function emitDone() {
        if (done) return;
        done = true;
        const event = 'data: [DONE]\n\n';
        if (outputBytes + byteLength(event) <= MAX_OUTPUT_BYTES) {
            outputBytes += byteLength(event);
            onOutput(event);
        }
    }

    function emitData(value) {
        const event = `data: ${value}\n\n`;
        if (
            outputEvents >= MAX_OUTPUT_EVENTS ||
            outputBytes + byteLength(event) > MAX_OUTPUT_BYTES
        ) {
            emitDone();
            return;
        }
        outputEvents += 1;
        outputBytes += byteLength(event);
        onOutput(event);
    }

    function processEvent(event) {
        if (done || byteLength(event) > MAX_EVENT_BYTES) return;
        const data = eventData(event);
        if (!data) return;
        if (data === '[DONE]') {
            emitDone();
            return;
        }

        let parsed;
        try {
            parsed = JSON.parse(data);
        } catch {
            return;
        }
        const delta = parsed?.choices?.[0]?.delta;
        if (!delta || typeof delta !== 'object') return;

        const safeDelta = {};
        const content = boundedString(delta.content, MAX_CONTENT_CHUNK_BYTES);
        if (content !== null) {
            const next = totalContentBytes + byteLength(content);
            if (next <= MAX_TOTAL_CONTENT_BYTES) {
                safeDelta.content = content;
                totalContentBytes = next;
            }
        }

        if (Array.isArray(delta.tool_calls)) {
            const toolCalls = delta.tool_calls
                .slice(0, MAX_TOOL_CALLS)
                .map((toolCall) => safeToolCall(toolCall, argumentBytes))
                .filter(Boolean);
            if (toolCalls.length) safeDelta.tool_calls = toolCalls;
        }

        if (!Object.keys(safeDelta).length) return;
        emitData(JSON.stringify({
            choices: [{ delta: safeDelta }],
        }));
    }

    return {
        push(value) {
            if (done || value === undefined || value === null) return;
            buffer += String(value);

            while (true) {
                const delimiter = eventDelimiter(buffer);
                if (!delimiter) {
                    if (byteLength(buffer) > MAX_BUFFER_BYTES) {
                        buffer = '';
                        droppingOversizedEvent = true;
                    }
                    return;
                }
                const event = buffer.slice(0, delimiter.index);
                buffer = buffer.slice(delimiter.index + delimiter.length);
                if (droppingOversizedEvent) {
                    droppingOversizedEvent = false;
                    continue;
                }
                processEvent(event);
                if (done) {
                    buffer = '';
                    return;
                }
            }
        },
        finish() {
            buffer = '';
            emitDone();
        },
    };
}

export async function relaySanitizedSseStream(stream, res) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    const parser = createSanitizedSseParser((event) => res.write(event));

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.finish();
}

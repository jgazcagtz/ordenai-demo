import { handleCerebrasRequest } from './_aiCerebrasAdapter.js';
import { handleDeepseekRequest } from './_aiDeepseekAdapter.js';
import {
    AI_RESULT_SCHEMA_VERSION,
    validateAiResult,
} from './_aiResultSchemas.js';
import { emitProductTelemetry } from './_productTelemetry.js';

const PUBLIC_RESULT_MAX_BYTES = 64 * 1024;
const PUBLIC_RESULT_DISCLOSURE =
    /\b(?:cerebras|deepseek|openai|anthropic|claude|api[_\s-]?key|system prompt|system instruction|developer message|service provider|ai provider|model provider|internal configuration|environment variable|upstream|model (?:name|id)|gpt(?:-[a-z0-9.]+)?|llama(?:[-\s]?[a-z0-9.]+)?)\b|\b(?:sk|csk|dsk)-[a-z0-9_-]{8,}\b/i;

function captureResponse() {
    const captured = {
        statusCode: 200,
        payload: null,
        headers: {},
    };
    const response = {
        status(code) {
            captured.statusCode = code;
            return this;
        },
        setHeader(name, value) {
            captured.headers[String(name).toLowerCase()] = value;
            return this;
        },
        json(value) {
            captured.payload = value;
            return this;
        },
        end(value = '') {
            captured.payload = value;
            return this;
        },
        flushHeaders() {},
    };
    return { captured, response };
}

async function captureAdapter(callback) {
    const { captured, response } = captureResponse();
    await callback(response);
    return captured;
}

function defaultAdapters() {
    return {
        cerebras: (body) => captureAdapter((response) =>
            handleCerebrasRequest(body, response)
        ),
        deepseek: (body) => captureAdapter((response) =>
            handleDeepseekRequest({
                method: 'POST',
                headers: { origin: '' },
                body,
            }, response)
        ),
    };
}

function configuredOrder(adapters, primary, fallbackEnabled) {
    const names = Object.keys(adapters);
    if (!names.length) return [];
    const selected = names.includes(primary) ? primary : names[0];
    if (!fallbackEnabled) return [selected];
    return [
        selected,
        ...names.filter((name) => name !== selected),
    ];
}

function sendNeutralFailure(res, statusCode = 503) {
    const safeStatus = Number.isSafeInteger(statusCode) &&
        statusCode >= 400 &&
        statusCode < 600
        ? statusCode
        : 503;
    return res.status(safeStatus).json({
        error: safeStatus >= 500
            ? 'AI service is temporarily unavailable'
            : 'AI request could not be completed',
    });
}

function safePublicResult(result) {
    let serialized;
    try {
        serialized = JSON.stringify(result);
    } catch {
        return false;
    }
    return Buffer.byteLength(serialized || '', 'utf8') <= PUBLIC_RESULT_MAX_BYTES &&
        !PUBLIC_RESULT_DISCLOSURE.test(serialized || '');
}

function sendNeutralSuccess(res, outcome, access, mode, requestId, telemetry = {}) {
    const payload = outcome?.payload &&
        typeof outcome.payload === 'object' &&
        !Array.isArray(outcome.payload)
        ? outcome.payload
        : {};
    const upstreamResult = Object.prototype.hasOwnProperty.call(payload, 'result')
        ? payload.result
        : null;
    const validated = validateAiResult(mode, upstreamResult);
    const result = validated.result;
    if (access?.kind === 'public' && !safePublicResult(result)) {
        return sendNeutralFailure(res, 502);
    }
    const scope = access?.scope || {};
    if (!validated.valid) {
        emitProductTelemetry('ai_schema_failure', scope, {
            success: false,
            mode,
            provider: telemetry.provider,
            warningCount: validated.warnings.length,
        });
    }
    emitProductTelemetry('ai_request_completed', scope, {
        success: true,
        mode,
        provider: telemetry.provider,
        durationMs: telemetry.durationMs,
        warningCount: validated.warnings.length,
    });
    return res.status(200).json({
        schemaVersion: AI_RESULT_SCHEMA_VERSION,
        result,
        warnings: [
            ...validated.warnings,
            ...(typeof payload.warning === 'string'
                ? [payload.warning.slice(0, 300)]
                : []),
        ],
        requestId: String(requestId || ''),
    });
}

export async function routeAiRequest(body, access, res, dependencies = {}) {
    const startedAt = Date.now();
    if (body?.stream === true) {
        const streamRequest = dependencies.streamRequest ||
            ((streamBody, streamResponse) =>
                handleCerebrasRequest(streamBody, streamResponse));
        return streamRequest(body, res, access);
    }

    const adapters = dependencies.adapters || defaultAdapters();
    const primary = dependencies.primary ||
        process.env.ORDENAI_AI_PRIMARY ||
        'cerebras';
    const fallbackEnabled = dependencies.fallbackEnabled ??
        process.env.ORDENAI_AI_FALLBACK !== 'false';
    const order = configuredOrder(adapters, primary, fallbackEnabled);
    let lastStatus = 503;

    for (const name of order) {
        let outcome;
        try {
            outcome = await adapters[name](body, access);
        } catch (error) {
            console.error(JSON.stringify({
                level: 'error',
                event: 'ai_adapter_failed',
                errorName: error?.name || 'Error',
            }));
            lastStatus = 503;
            continue;
        }
        const statusCode = Number(outcome?.statusCode || 500);
        if (statusCode >= 200 && statusCode < 300) {
            return sendNeutralSuccess(
                res,
                outcome,
                access,
                String(body?.mode || 'menu_generation'),
                dependencies.requestId,
                {
                    provider: name,
                    durationMs: Date.now() - startedAt,
                }
            );
        }
        lastStatus = statusCode;
        if (statusCode < 500) break;
    }

    emitProductTelemetry('ai_request_completed', access?.scope || {}, {
        success: false,
        mode: String(body?.mode || 'menu_generation'),
        durationMs: Date.now() - startedAt,
    });
    return sendNeutralFailure(res, lastStatus);
}

export const __test__ = {
    captureResponse,
    configuredOrder,
    safePublicResult,
    sendNeutralSuccess,
};

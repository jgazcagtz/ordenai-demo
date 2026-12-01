// Streaming chat hook — consumes provider-neutral SSE responses, executes
// tool calls against agentTools, and loops until the assistant returns a final
// message. Designed for the AgentLauncher multi-agent UI.

import { useCallback, useRef, useState } from 'react';
import i18n from '../i18n';
import { executeTool, getToolsForAgent, DESTRUCTIVE_TOOLS, type ToolCall } from '../services/agentTools';
import { getAgent, type AgentContext } from '../services/agents';
import { getErrorMessage } from '../utils/errors';
import {
    buildAiRequestSecurity,
    resolveAiTenantScope,
} from '../services/aiService';

export interface ChatMessage {
    id: string;
    role: 'user' | 'assistant' | 'system' | 'tool';
    content: string;
    tool_call_id?: string;
    tool_calls?: ToolCall[];
    name?: string;           // for tool messages
    timestamp: Date;
    agentId?: string;
    streaming?: boolean;
    pendingTool?: ToolCall;  // awaiting user confirmation for destructive tools
}

export interface UseStreamingChatOptions {
    agentId: string;
    restaurantId: string;
    context?: AgentContext;
    onToolConfirm?: (call: ToolCall) => Promise<boolean>;
}

export function useStreamingChat({ agentId, restaurantId, context, onToolConfirm }: UseStreamingChatOptions) {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [isStreaming, setIsStreaming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const stop = useCallback(() => {
        abortRef.current?.abort();
        abortRef.current = null;
        setIsStreaming(false);
    }, []);

    const reset = useCallback(() => {
        setMessages([]);
        setError(null);
    }, []);

    const send = useCallback(async (userText: string) => {
        const agent = getAgent(agentId);
        if (!agent) {
            setError(`Unknown agent: ${agentId}`);
            return;
        }

        setError(null);
        setIsStreaming(true);

        const userMessage: ChatMessage = {
            id: `u-${Date.now()}`,
            role: 'user',
            content: userText,
            timestamp: new Date(),
            agentId,
        };
        setMessages(prev => [...prev, userMessage]);

        const assistantId = `a-${Date.now()}`;
        setMessages(prev => [...prev, {
            id: assistantId,
            role: 'assistant',
            content: '',
            timestamp: new Date(),
            agentId,
            streaming: true,
        }]);

        const ctx: AgentContext = { ...context, language: i18n.language };
        const systemPrompt = agent.systemPrompt(ctx);

        try {
            await runAgentLoop({
                restaurantId,
                scope: resolveAiTenantScope(context as Record<string, unknown>),
                agentId,
                systemPrompt,
                userText,
                currentMessages: messages,
                assistantId,
                setMessages,
                onToolConfirm,
                abortRef,
            });
        } catch (err: unknown) {
            if (!(err instanceof DOMException && err.name === 'AbortError')) {
                console.error('Streaming error:', err);
                setError(getErrorMessage(err, 'Streaming failed'));
                setMessages(prev => prev.map(m =>
                    m.id === assistantId
                        ? { ...m, content: i18n.t('agents.error'), streaming: false }
                        : m
                ));
            }
        } finally {
            setIsStreaming(false);
            abortRef.current = null;
        }
    }, [agentId, restaurantId, context, messages, onToolConfirm]);

    return { messages, isStreaming, error, send, stop, reset, setMessages };
}

// ─── Internal: agent loop (call model → run tools → call model again) ──────

interface RunLoopArgs {
    restaurantId: string;
    scope: { orgId: string; locationId: string };
    agentId: string;
    systemPrompt: string;
    userText: string;
    currentMessages: ChatMessage[];
    assistantId: string;
    setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
    onToolConfirm?: (call: ToolCall) => Promise<boolean>;
    abortRef: React.MutableRefObject<AbortController | null>;
}

interface ApiMessage {
    role: ChatMessage['role'];
    content: string;
    tool_call_id?: string;
    tool_calls?: ToolCall[];
    name?: string;
}

async function runAgentLoop(args: RunLoopArgs) {
    const agent = getAgent(args.agentId)!;
    const tools = getToolsForAgent(args.agentId);

    // Build message stack for API
    const apiMessages: ApiMessage[] = [
        { role: 'system', content: args.systemPrompt },
        ...args.currentMessages
            .filter(m => m.role !== 'system')
            .map(m => ({ role: m.role, content: m.content, ...(m.tool_call_id ? { tool_call_id: m.tool_call_id } : {}), ...(m.name ? { name: m.name } : {}), ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}) })),
        { role: 'user', content: args.userText },
    ];

    let assistantContent = '';
    let assistantToolCalls: ToolCall[] | undefined;
    let iterations = 0;
    const MAX_ITERATIONS = 5;

    while (iterations < MAX_ITERATIONS) {
        iterations++;
        args.abortRef.current = new AbortController();

        const security = await buildAiRequestSecurity(true, args.scope);
        const res = await fetch('/api/ai', {
            method: 'POST',
            headers: security.headers,
            signal: args.abortRef.current.signal,
            body: JSON.stringify({
                prompt: apiMessages,
                mode: agent.mode,
                context: {
                    language: i18n.language || 'es',
                    restaurantId: args.restaurantId,
                    ...security.context,
                },
                stream: true,
                tools: tools.length > 0 ? tools : undefined,
            }),
        });

        if (!res.ok || !res.body) {
            const text = await res.text().catch(() => '');
            throw new Error(`AI stream failed: ${res.status} ${text.slice(0, 200)}`);
        }

        const { content, toolCalls } = await consumeStream(res.body, (partial) => {
            assistantContent = partial;
            args.setMessages(prev => prev.map(m =>
                m.id === args.assistantId ? { ...m, content: partial } : m
            ));
        });

        assistantContent = content;
        assistantToolCalls = toolCalls;

        // If no tool calls, we're done
        if (!toolCalls || toolCalls.length === 0) {
            args.setMessages(prev => prev.map(m =>
                m.id === args.assistantId ? { ...m, content, streaming: false } : m
            ));
            break;
        }

        // Record assistant turn with tool_calls in the API message stack
        apiMessages.push({
            role: 'assistant',
            content: content || '',
            tool_calls: toolCalls,
        });

        // Execute each tool call (with confirmation for destructive ones)
        for (const call of toolCalls) {
            if (DESTRUCTIVE_TOOLS.has(call.function.name)) {
                if (!args.onToolConfirm) {
                    apiMessages.push({
                        tool_call_id: call.id,
                        role: 'tool',
                        name: call.function.name,
                        content: JSON.stringify({
                            error: 'This action was not executed because confirmation is unavailable.',
                        }),
                    });
                    continue;
                }
                const confirmed = await args.onToolConfirm(call);
                if (!confirmed) {
                    apiMessages.push({
                        tool_call_id: call.id,
                        role: 'tool',
                        name: call.function.name,
                        content: JSON.stringify({ error: 'User declined to execute this tool.' }),
                    });
                    continue;
                }
            }
            const result = await executeTool(call, args.scope);
            apiMessages.push({
                tool_call_id: result.tool_call_id,
                role: 'tool',
                name: result.name,
                content: result.content,
            });
        }

        // Reset assistant bubble for next iteration
        args.setMessages(prev => prev.map(m =>
            m.id === args.assistantId ? { ...m, content: '', streaming: true } : m
        ));
    }

    if (iterations >= MAX_ITERATIONS && assistantToolCalls && assistantToolCalls.length > 0) {
        args.setMessages(prev => prev.map(m =>
            m.id === args.assistantId
                ? { ...m, content: assistantContent || i18n.t('agents.error'), streaming: false }
                : m
        ));
    }
}

// Parse the neutral SSE stream. Accumulates content deltas and tool_calls.
async function consumeStream(
    body: ReadableStream<Uint8Array>,
    onProgress: (partial: string) => void,
): Promise<{ content: string; toolCalls?: ToolCall[] }> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    const toolCallsMap: Map<number, ToolCall> = new Map();

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, newlineIdx).trim();
            buffer = buffer.slice(newlineIdx + 1);
            if (!line || !line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            try {
                const chunk = JSON.parse(data);
                const delta = chunk.choices?.[0]?.delta;
                if (!delta) continue;
                if (typeof delta.content === 'string') {
                    content += delta.content;
                    onProgress(content);
                }
                if (Array.isArray(delta.tool_calls)) {
                    for (const tc of delta.tool_calls) {
                        const idx = tc.index ?? 0;
                        const existing = toolCallsMap.get(idx) || {
                            id: tc.id || `call-${idx}`,
                            type: 'function' as const,
                            function: { name: '', arguments: '' },
                        };
                        if (tc.id) existing.id = tc.id;
                        if (tc.function?.name) existing.function.name = tc.function.name;
                        if (tc.function?.arguments) existing.function.arguments += tc.function.arguments;
                        toolCallsMap.set(idx, existing);
                    }
                }
            } catch {
                // Skip unparseable chunks
            }
        }
    }

    const toolCalls = toolCallsMap.size > 0 ? Array.from(toolCallsMap.values()) : undefined;
    return { content, toolCalls };
}

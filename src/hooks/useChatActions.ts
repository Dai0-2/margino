import { ReaderVisualContext, renderVisualPage, visualPage } from '../services/readerVisualContext';
import { useCallback, useContext } from 'react';
import { sendToCodex, sendToOpenAI } from '../services/bridge';
import { useAppStore } from '../store/useAppStore';
import { readPaperText } from '../services/files';
import { cachePaperChunks, loadPaperChunks } from '../services/database';
import {
  buildPaperContext,
  chunksFromPages,
  citationsFromAnswer,
  pagesFromLegacyText,
} from '../services/paperContext';

export function useChatActions() {
  const reader = useContext(ReaderVisualContext);
  const store = useAppStore();
  const submit = useCallback(async (question: string, replaceAssistantId?: string) => {
    const current = useAppStore.getState();
    const trimmedQuestion = question.trim();
    if (!trimmedQuestion || current.sending) return;
    const ready = current.providerMode === 'api' ? current.apiState === 'connected' : current.bridgeState === 'connected';
    if (!ready) { current.setInitialized(false); return; }
    const replacedIndex = replaceAssistantId
      ? current.messages.findIndex((message) => message.id === replaceAssistantId)
      : -1;
    const priorUserMessage = replacedIndex > 0
      ? [...current.messages.slice(0, replacedIndex)].reverse().find((message) => message.role === 'user')
      : undefined;
    const quotedReply = replaceAssistantId
      ? (priorUserMessage?.quotedText
        ? { messageId: priorUserMessage.quotedMessageId || '', text: priorUserMessage.quotedText }
        : null)
      : current.quotedReply;
    const selectedPassage = replaceAssistantId
      ? (priorUserMessage?.selectedText
        ? {
            id: priorUserMessage.id,
            paperId: current.paper?.id || '',
            page: priorUserMessage.selectedPage || current.paper?.currentPage || 1,
            text: priorUserMessage.selectedText,
            createdAt: priorUserMessage.createdAt || Date.now(),
          }
        : null)
      : current.selection;
    const assistantId = replaceAssistantId || crypto.randomUUID();
    if (replaceAssistantId) current.updateMessage(assistantId, {
      content: current.uiLanguage === 'zh' ? '正在重新生成…' : 'Regenerating…',
      model: current.model,
      firstTokenMs: undefined,
      durationMs: undefined,
      pending: true,
      error: false,
      feedback: undefined,
      feedbackDetail: undefined,
    });
    else {
      current.addMessage({
        id: crypto.randomUUID(),
        paperId: current.paper?.id,
        threadId: current.activeThreadId || undefined,
        role: 'user',
        content: trimmedQuestion,
        quotedMessageId: quotedReply?.messageId,
        quotedText: quotedReply?.text,
        selectedText: selectedPassage?.text,
        selectedPage: selectedPassage?.page,
        createdAt: Date.now(),
      });
      current.addMessage({
        id: assistantId,
        paperId: current.paper?.id,
        threadId: current.activeThreadId || undefined,
        role: 'assistant',
        content: current.uiLanguage === 'zh' ? '正在思考…' : 'Thinking…',
        model: current.model,
        createdAt: Date.now() + 1,
        pending: true,
      });
    }
    current.setDraft('');
    if (quotedReply) current.setQuotedReply(null);
    if (!replaceAssistantId && selectedPassage) current.setSelection(null);
    current.setSending(true);
    const startedAt = performance.now();
    let firstTokenMs: number | undefined;
    let streamTimer: ReturnType<typeof setTimeout> | undefined;
    let streamed = '';
    const flushStream = () => {
      streamTimer = undefined;
      current.updateMessage(assistantId, {
        content: streamed,
        progress: current.uiLanguage === 'zh' ? '正在生成回答…' : 'Writing answer…',
        pending: true,
      });
    };
    try {
      let paperChunks = current.paperChunks;
      if (current.paper && !paperChunks.length) {
        paperChunks = await loadPaperChunks(current.paper.id).catch(() => []);
        if (paperChunks.length) current.setPaperChunks(paperChunks);
      }
      if (current.paper && !paperChunks.length && !selectedPassage) {
        current.updateMessage(assistantId, {
          content: '',
          progress: current.uiLanguage === 'zh' ? '正在首次建立论文索引…' : 'Building the paper index for the first time…',
          pending: true,
        });
        const paperText = await readPaperText(current.paper.url).catch(() => '');
        if (paperText) {
          paperChunks = await cachePaperChunks(
            current.paper.id,
            chunksFromPages(current.paper.id, pagesFromLegacyText(paperText)),
          );
          current.setPaperText(paperText);
          current.setPaperChunks(paperChunks);
        }
      }
      const history = current.messages
        .filter((message) => !message.pending && message.id !== replaceAssistantId)
        .slice(-6)
        .map((message) => {
          const excerpt = message.selectedText
            ? `[Quoted Page ${message.selectedPage || '?'}]: ${message.selectedText.slice(0, 400)}\n`
            : message.quotedText
              ? `[Quoted Answer]: ${message.quotedText.slice(0, 400)}\n`
              : '';
          return `${message.role.toUpperCase()}: ${excerpt}${message.content}`;
        })
        .join('\n\n')
        .slice(-8_000);
      const attachmentContext = current.attachments
        .filter((item) => item.kind !== 'image')
        .map((item) => `ATTACHMENT: ${item.name}\n${item.text}`)
        .join('\n\n')
        .slice(0, 16_000);
      const images = current.attachments
        .filter((item) => item.kind === 'image' && item.dataUrl)
        .slice(-2)
        .map((item) => item.dataUrl as string);
      const imagePage = reader && !images.length ? visualPage(question, paperChunks, reader.page) : undefined;
      if (reader && imagePage) images.push(await renderVisualPage(reader.document, imagePage));
      const paperContext = buildPaperContext({
        paper: current.paper,
        chunks: paperChunks,
        selection: selectedPassage,
        question: trimmedQuestion,
      });
      const quotedContext = quotedReply
        ? `SELECTED ASSISTANT ANSWER\n${quotedReply.text}`
        : '';
      const selectedPrompt = selectedPassage
        ? `Referenced excerpt from Page ${selectedPassage.page} of the paper:\n"""\n${selectedPassage.text.slice(0, 4_000)}\n"""\nFocus your answer directly on this referenced excerpt first, using the surrounding paper context only to clarify or verify it.`
        : '';
      const quotedPrompt = quotedReply
        ? `Referenced excerpt from previous assistant answer:\n"""\n${quotedReply.text.slice(0, 3_000)}\n"""`
        : '';
      const promptQuestion = selectedPrompt || quotedPrompt
        ? [selectedPrompt, quotedPrompt, `User request:\n${trimmedQuestion}`].filter(Boolean).join('\n\n')
        : trimmedQuestion;
      const context = [
        paperContext,
        imagePage ? `Attached PDF image: [Page ${imagePage}]. Verify the requested figure or table label before interpreting it.` : '',
        attachmentContext,
        quotedContext,
        `RECENT CONVERSATION\n${history}`,
      ].filter(Boolean).join('\n\n');
      const responseLanguage = current.promptLanguage === 'auto' ? current.uiLanguage : current.promptLanguage;
      const onEvent = (event: { event?: string; stage?: string; delta?: string }) => {
        if (event.event === 'delta' && event.delta) {
          if (firstTokenMs === undefined) firstTokenMs = Math.round(performance.now() - startedAt);
          streamed += event.delta;
          if (streamTimer === undefined) streamTimer = setTimeout(flushStream, 32);
          return;
        }
        const stages: Record<string, [string, string]> = {
          accepted: ['Preparing paper context…', '正在准备论文上下文…'],
          connected: ['Connected to the model…', '已连接模型…'],
          reasoning: ['Analyzing the paper…', '正在分析论文…'],
          writing: ['Writing the answer…', '正在生成回答…'],
        };
        const label = event.stage ? stages[event.stage] : undefined;
        if (label) current.updateMessage(assistantId, {
          content: streamed,
          progress: current.uiLanguage === 'zh' ? label[1] : label[0],
        });
      };
      const result = current.providerMode === 'api'
        ? await sendToOpenAI(promptQuestion, context, images, current.model, current.apiBaseUrl, current.apiProtocol, responseLanguage, onEvent)
        : await sendToCodex(
            promptQuestion,
            context,
            images,
            current.model === 'ChatGPT via Codex' ? undefined : current.model,
            responseLanguage,
            onEvent,
          );
      if (streamTimer !== undefined) {
        clearTimeout(streamTimer);
        streamTimer = undefined;
      }
      const answer = result.answer || streamed;
      const durationMs = Math.round(performance.now() - startedAt);
      current.updateMessage(assistantId, result.ok && answer ? {
        content: answer,
        citations: citationsFromAnswer(answer, paperChunks),
        firstTokenMs: firstTokenMs ?? durationMs,
        durationMs,
        progress: undefined,
        pending: false,
      } : {
        content: result.error || (current.uiLanguage === 'zh' ? '无法获得回答。' : 'Unable to get a response.'),
        durationMs,
        progress: undefined,
        pending: false,
        error: true,
      });
    } catch (reason) {
      current.updateMessage(assistantId, {
        content: reason instanceof Error
          ? reason.message
          : current.uiLanguage === 'zh' ? '无法获得回答。' : 'Unable to get a response.',
        durationMs: Math.round(performance.now() - startedAt),
        progress: undefined,
        pending: false,
        error: true,
      });
    } finally {
      if (streamTimer !== undefined) clearTimeout(streamTimer);
      current.setSending(false);
    }
  }, [reader]);
  return { submit, sending: store.sending };
}

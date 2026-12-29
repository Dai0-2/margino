import { Bookmark, Check, Copy, MessageSquareQuote, Pencil, Quote, RefreshCw, Tag, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { Citation } from './Citation';
import { useAppStore } from '../../store/useAppStore';
import { useChatActions } from '../../hooks/useChatActions';
import { text } from '../../i18n';
import { saveAiAnswerAsNote } from '../../repositories/libraryRepository';
import { normalizeMathDelimiters } from '../../services/markdown';

const tagOptions = { en: ['Key finding', 'Method', 'Limitation', 'Question'], zh: ['关键发现', '研究方法', '局限性', '待确认'] };
const feedbackOptions = { en: ['Incorrect', 'Unclear', 'Missing context', 'Too verbose'], zh: ['内容不正确', '表述不清', '缺少上下文', '过于冗长'] };
interface AnswerSelection { messageId: string; text: string; left: number; top: number }

function noteTitle(content: string, language: 'en' | 'zh'): string {
  const firstLine = content
    .replace(/[#*_>`\[\]]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  const prefix = language === 'zh' ? 'AI 笔记' : 'AI note';
  return firstLine ? `${prefix} · ${firstLine.slice(0, 72)}` : prefix;
}

export function Conversation() {
  const { messages, paper, uiLanguage, sending, updateMessage, setDraft, setMessages, setPaper, setQuotedReply, setSelection } = useAppStore();
  const { submit } = useChatActions();
  const [tagging, setTagging] = useState<string | null>(null);
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const [savingNote, setSavingNote] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ id: string; message: string } | null>(null);
  const [answerSelection, setAnswerSelection] = useState<AnswerSelection | null>(null);
  useEffect(() => {
    const dismiss = () => setAnswerSelection(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    document.addEventListener('scroll', dismiss, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('keydown', escape);
    };
  }, []);
  const captureAnswerSelection = (messageId: string, body: HTMLElement, clientX = 0, clientY = 0) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !selection.anchorNode || !selection.focusNode
      || !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) {
      setAnswerSelection(null);
      return;
    }
    const selectedText = selection.toString().replace(/\s+/g, ' ').trim().slice(0, 4_000);
    if (!selectedText) {
      setAnswerSelection(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const rect = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    const center = rect && rect.width ? rect.left + rect.width / 2 : clientX;
    const below = rect && rect.height ? rect.bottom + 8 : clientY + 8;
    const above = rect && rect.height ? rect.top - 38 : clientY - 38;
    setAnswerSelection({
      messageId,
      text: selectedText,
      left: Math.min(Math.max(center, 54), window.innerWidth - 54),
      top: below <= window.innerHeight - 40 ? below : Math.max(8, above),
    });
  };
  const quoteAnswerSelection = () => {
    if (!answerSelection) return;
    setQuotedReply({ messageId: answerSelection.messageId, text: answerSelection.text });
    window.getSelection()?.removeAllRanges();
    setAnswerSelection(null);
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('paperflow:focus-composer')));
  };
  const regenerate = (index: number, id: string) => {
    const question = [...messages.slice(0, index)].reverse().find((item) => item.role === 'user')?.content;
    if (question) void submit(question, id);
  };
  const copy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content); updateMessage(id, { copied: true });
    window.setTimeout(() => updateMessage(id, { copied: false }), 1400);
  };
  const edit = (index: number) => {
    const target = messages[index];
    if (!target) return;
    setDraft(target.content);
    if (target.selectedText && paper) {
      setSelection({
        id: crypto.randomUUID(),
        paperId: paper.id,
        page: target.selectedPage || paper.currentPage || 1,
        text: target.selectedText,
        createdAt: Date.now(),
      });
    }
    if (target.quotedText) {
      setQuotedReply({
        messageId: target.quotedMessageId || '',
        text: target.quotedText,
      });
    }
    setMessages(messages.slice(0, index));
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('paperflow:focus-composer')));
  };
  const toggleTag = (id: string, tag: string, current: string[] = []) => updateMessage(id, { tags: current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag] });
  const save = async (id: string, content: string) => {
    if (!paper || savingNote) return;
    setSavingNote(id);
    setSaveError(null);
    try {
      const result = await saveAiAnswerAsNote(
        paper.id,
        id,
        noteTitle(content, uiLanguage),
        content,
      );
      setPaper(result.paper);
      updateMessage(id, { saved: true });
    } catch (reason) {
      setSaveError({
        id,
        message: reason instanceof Error
          ? reason.message
          : text(uiLanguage, 'Could not save this answer as a note.', '无法将该回答保存为笔记。'),
      });
    } finally {
      setSavingNote(null);
    }
  };
  return <div className="conversation" aria-live="polite" aria-busy={messages.some((message) => message.pending)}>
    {messages.map((message, index) => <article className={`message ${message.role}${message.pending ? ' pending' : ''}${message.error ? ' error' : ''}`} key={message.id}>
      <div className="message-label">{message.role === 'assistant' ? <><span className="assistant-mark"><Check size={10} /></span>Margino</> : text(uiLanguage, 'You', '你')}</div>
      {message.role === 'assistant' && message.model && <div className="message-runtime">
        <span>{message.model}</span>
        {message.firstTokenMs !== undefined && <span>{text(
          uiLanguage,
          `First response ${(message.firstTokenMs / 1000).toFixed(1)}s`,
          `首字 ${(message.firstTokenMs / 1000).toFixed(1)} 秒`,
        )}</span>}
      </div>}
      {message.progress && <div className="message-progress"><span />{message.progress}</div>}
      <div
        className="message-body"
        onPointerUp={message.role === 'assistant' && !message.pending
          ? (event) => captureAnswerSelection(message.id, event.currentTarget, event.clientX, event.clientY)
          : undefined}
      >
        {message.role === 'user' && message.quotedText && <div className="message-quote">
          <MessageSquareQuote size={13} />
          <span>{message.quotedText}</span>
        </div>}
        {message.role === 'user' && message.selectedText && <div className="message-quote message-selection-quote">
          <Quote size={13} />
          <div className="message-quote-content">
            {message.selectedPage !== undefined && <strong>{text(uiLanguage, `Page ${message.selectedPage}`, `第 ${message.selectedPage} 页`)}</strong>}
            <span>{message.selectedText}</span>
          </div>
        </div>}
        <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, {
          output: 'htmlAndMathml',
          strict: 'ignore',
          throwOnError: false,
          trust: false,
        }]]}
      >{normalizeMathDelimiters(message.content)}</ReactMarkdown>
      </div>
      {(message.citations?.length || message.citation) && <div className="citations">{(message.citations || (message.citation ? [message.citation] : [])).map((citation) => <Citation key={`${message.id}-${citation.page}-${citation.label}`} citation={citation} />)}</div>}
      {!!message.tags?.length && <div className="message-tags">{message.tags.map((tag) => <button key={tag} onClick={() => toggleTag(message.id, tag, message.tags)}>{tag}<X size={10} /></button>)}</div>}
      {!message.pending && <div className="message-actions" aria-label={text(uiLanguage, 'Message actions', '消息操作')}>
        <button title={text(uiLanguage, 'Copy', '复制')} onClick={() => void copy(message.id, message.content)}>{message.copied ? <Check size={14} /> : <Copy size={14} />}</button>
        {message.role === 'user' && <button disabled={sending} title={text(uiLanguage, 'Edit and resend', '编辑并重新发送')} onClick={() => edit(index)}><Pencil size={14} /></button>}
        {message.role === 'assistant' && <><button disabled={sending} title={text(uiLanguage, 'Regenerate', '重新生成')} onClick={() => regenerate(index, message.id)}><RefreshCw size={14} /></button><button disabled={savingNote === message.id || message.saved} data-active={message.saved} title={message.saved ? text(uiLanguage, 'Saved as a library note', '已收藏为资料库笔记') : text(uiLanguage, 'Save as a library note', '收藏为资料库笔记')} onClick={() => void save(message.id, message.content)}>{message.saved ? <Check size={14} /> : <Bookmark size={14} />}</button><button data-active={tagging === message.id} title={text(uiLanguage, 'Add tag', '添加标签')} onClick={() => setTagging(tagging === message.id ? null : message.id)}><Tag size={14} /></button><button data-active={message.feedback === 'up'} title={text(uiLanguage, 'Helpful', '有帮助')} onClick={() => updateMessage(message.id, { feedback: message.feedback === 'up' ? undefined : 'up', feedbackDetail: undefined })}><ThumbsUp size={14} /></button><button data-active={message.feedback === 'down'} title={text(uiLanguage, 'Not helpful', '没有帮助')} onClick={() => { updateMessage(message.id, { feedback: 'down' }); setFeedbackFor(message.id); }}><ThumbsDown size={14} /></button></>}
      </div>}
      {saveError?.id === message.id && <div className="message-save-error" role="alert">{saveError.message}</div>}
      {tagging === message.id && <div className="message-panel"><strong>{text(uiLanguage, 'Tags', '标签')}</strong><div>{tagOptions[uiLanguage].map((tag) => <button data-active={message.tags?.includes(tag)} key={tag} onClick={() => toggleTag(message.id, tag, message.tags)}>{tag}</button>)}</div></div>}
      {feedbackFor === message.id && <div className="message-panel feedback-panel"><strong>{text(uiLanguage, 'What could be improved?', '哪里需要改进？')}</strong><div>{feedbackOptions[uiLanguage].map((reason) => <button data-active={message.feedbackDetail === reason} key={reason} onClick={() => { updateMessage(message.id, { feedback: 'down', feedbackDetail: reason }); setFeedbackFor(null); }}>{reason}</button>)}</div><button className="dismiss-feedback" onClick={() => setFeedbackFor(null)}>{text(uiLanguage, 'Dismiss', '关闭')}</button></div>}
    </article>)}
    {answerSelection && <button
      className="answer-selection-action"
      style={{ left: answerSelection.left, top: answerSelection.top }}
      aria-label={text(uiLanguage, 'Ask about selected answer', '针对选中内容提问')}
      onPointerDown={(event) => event.preventDefault()}
      onClick={quoteAnswerSelection}
    >
      <MessageSquareQuote size={14} />
      {text(uiLanguage, 'Ask', '提问')}
    </button>}
  </div>;
}

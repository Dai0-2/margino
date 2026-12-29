import Dexie from 'dexie';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Conversation } from '../../src/components/chat/Conversation';
import { Composer } from '../../src/components/composer/Composer';
import { ModelSelector } from '../../src/components/composer/ModelSelector';
import { DATABASE_NAME, database } from '../../src/db/PaperFlowDatabase';
import { getPaperRelations } from '../../src/repositories/libraryRepository';
import { resetBridgeProbeForTests } from '../../src/services/bridge';
import { openPaperWorkspace } from '../../src/services/database';
import { useAppStore } from '../../src/store/useAppStore';

beforeEach(async () => {
  database.close();
  await Dexie.delete(DATABASE_NAME);
  useAppStore.setState({
    messages: [],
    paper: null,
    sending: false,
    apiModels: [],
    codexModels: [],
    bridgeState: 'disconnected',
    uiLanguage: 'en',
    quotedReply: null,
  });
});

afterEach(async () => {
  cleanup();
  Reflect.deleteProperty(HTMLDivElement.prototype, 'showPopover');
  Reflect.deleteProperty(HTMLDivElement.prototype, 'hidePopover');
  resetBridgeProbeForTests();
  vi.unstubAllGlobals();
  database.close();
  await Dexie.delete(DATABASE_NAME);
});

// jsdom hides manual popovers but does not implement the browser's popover API.
function renderModelSelector(close = vi.fn()) {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  const prototype = HTMLDivElement.prototype;
  Object.defineProperties(prototype, {
    showPopover: { configurable: true, value(this: HTMLElement) { this.style.display = 'block'; } },
    hidePopover: { configurable: true, value(this: HTMLElement) { this.style.display = 'none'; } },
  });
  render(<><button>Choose model</button><ModelSelector close={close} /></>);
  expect(screen.getByRole('dialog', { name: 'Choose model' })).toBeVisible();
}

describe('conversation actions', () => {
  it('renders bracket-delimited inline and display formulas with KaTeX', () => {
    useAppStore.setState({
      messages: [{
        id: 'assistant:math',
        role: 'assistant',
        content: [
          '## Reward calibration',
          '',
          '其中，\\(\\mathbf{1}[y \\equiv y^*]\\) 表示正确性。',
          '',
          '\\[',
          '\\boxed{R_{\\text{RLCR}}(y,q,y^*) = \\mathbf{1}[y \\equiv y^*] - (q-\\mathbf{1}[y \\equiv y^*])^2}',
          '\\]',
          '',
          '[ \\mathrm{LayerNorm}\\bigl(x+\\mathrm{Sublayer}(x)\\bigr) ]',
          '',
          '其中 (\\mathrm{Residual}(x)) 是残差输出。',
        ].join('\n'),
      }],
    });

    const { container } = render(<Conversation />);

    expect(container.querySelector('.message-body h2')).toHaveTextContent('Reward calibration');
    const visibleMath = Array.from(container.querySelectorAll('.message-body .katex-html'))
      .map((element) => element.textContent)
      .join(' ');
    expect(visibleMath).toContain('RLCR');
    expect(visibleMath).toContain('y≡y');
    expect(visibleMath).toContain('LayerNorm');
    expect(visibleMath).toContain('Residual');
    expect(container.querySelectorAll('.message-body .katex')).toHaveLength(4);
    expect(container.querySelector('.message-body .katex-display')).toBeInTheDocument();
    expect(container.querySelector('.message-body .katex-error')).not.toBeInTheDocument();
  });

  it('quotes selected assistant text in the composer and allows removing it', async () => {
    useAppStore.setState({
      messages: [{
        id: 'assistant:selection',
        role: 'assistant',
        content: 'The evidence supports a more precise follow-up question.',
      }],
      uiLanguage: 'en',
    });

    render(<><Conversation /><Composer /></>);
    const answer = screen.getByText('The evidence supports a more precise follow-up question.');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(answer);
    selection?.removeAllRanges();
    selection?.addRange(range);
    fireEvent.pointerUp(answer.closest('.message-body') as HTMLElement, { clientX: 120, clientY: 160 });

    await userEvent.click(screen.getByRole('button', { name: 'Ask about selected answer' }));
    expect(useAppStore.getState().quotedReply).toEqual({
      messageId: 'assistant:selection',
      text: 'The evidence supports a more precise follow-up question.',
    });
    expect(screen.getByText('Quoted answer')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Remove quoted answer' }));
    expect(useAppStore.getState().quotedReply).toBeNull();
  });

  it('saves an assistant response as a visible library note', async () => {
    const { paper } = await openPaperWorkspace({
      id: 'paper:conversation',
      shortTitle: 'CONVERSATION',
      title: 'Conversation Paper',
      source: 'PDF',
      url: 'https://example.com/conversation.pdf',
    });
    useAppStore.setState({
      paper,
      messages: [{
        id: 'assistant:1',
        paperId: paper.id,
        role: 'assistant',
        content: '## Key result\n\nEvidence from the paper.',
        model: 'gpt-4.1-mini',
      }],
    });

    render(<Conversation />);
    await userEvent.click(screen.getByTitle('Save as a library note'));

    await waitFor(async () => {
      expect((await getPaperRelations(paper.id)).notes).toHaveLength(1);
    });
    expect(screen.getByTitle('Saved as a library note')).toBeDisabled();
    expect((await getPaperRelations(paper.id)).notes[0]).toMatchObject({
      title: 'AI note · Key result',
      content: '## Key result\n\nEvidence from the paper.',
    });
  });

  it('uses the Codex default without stale hardcoded models and persists an override', async () => {
    const close = vi.fn();
    useAppStore.setState({
      providerMode: 'chatgpt',
      model: 'ChatGPT via Codex',
      uiLanguage: 'en',
    });

    renderModelSelector(close);
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'gpt-5.6-sol' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Custom model ID'), 'gpt-current-custom');
    await userEvent.click(screen.getByRole('button', { name: 'Use' }));

    expect(useAppStore.getState().model).toBe('gpt-current-custom');
    expect(localStorage.getItem('paperflow:codex-model')).toBe('gpt-current-custom');
    expect(close).toHaveBeenCalledOnce();
  });

  it('uses provider-discovered models in the API model menu', () => {
    useAppStore.setState({
      providerMode: 'api',
      model: 'deepseek-chat',
      apiModels: ['deepseek-chat', 'deepseek-reasoner'],
      uiLanguage: 'en',
    });

    renderModelSelector();

    expect(screen.getByRole('button', { name: 'deepseek-chat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'deepseek-reasoner' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'gpt-5.5' })).not.toBeInTheDocument();
  });

  it('loads the current ChatGPT account model list from the native host', async () => {
    const actions: string[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        lastError: undefined,
        sendNativeMessage: (
          _host: string,
          payload: { action: string },
          callback: (response: unknown) => void,
        ) => {
          actions.push(payload.action);
          callback(payload.action === 'status'
            ? { ok: true, protocolVersion: 1, codexAvailable: true }
            : { ok: true, models: ['gpt-5.6-luna', 'gpt-5.5-codex'] });
        },
      },
    });
    useAppStore.setState({
      providerMode: 'chatgpt',
      model: 'ChatGPT via Codex',
      bridgeState: 'connected',
      uiLanguage: 'en',
    });

    renderModelSelector();

    expect(await screen.findByRole('button', { name: 'gpt-5.6-luna' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'gpt-5.5-codex' })).toBeInTheDocument();
    expect(actions).toEqual(['status', 'codex.models']);
  });

  it('clears selected passage on submit, displays it in the user message, and focuses the prompt on it', async () => {
    const sentPayloads: Array<{ action: string; question?: string; context?: string }> = [];
    let emitPortMessage: ((response: unknown) => void) | undefined;
    vi.stubGlobal('chrome', {
      runtime: {
        lastError: undefined,
        sendNativeMessage: (
          _host: string,
          payload: { action: string; question?: string; context?: string },
          callback: (response: unknown) => void,
        ) => {
          sentPayloads.push(payload);
          callback({ ok: true, protocolVersion: 1, codexAvailable: true });
        },
        connectNative: () => ({
          onMessage: {
            addListener: (listener: (response: unknown) => void) => {
              emitPortMessage = listener;
            },
          },
          onDisconnect: { addListener: () => undefined },
          postMessage: (payload: { action: string; question?: string; context?: string }) => {
            sentPayloads.push(payload);
          },
          disconnect: () => undefined,
        }),
      },
    });
    useAppStore.setState({
      providerMode: 'chatgpt',
      bridgeState: 'connected',
      model: 'ChatGPT via Codex',
      uiLanguage: 'en',
      paper: {
        id: 'paper:selection-test',
        shortTitle: 'GEA',
        title: 'Group-Evolving Agents',
        source: 'arXiv',
        url: 'https://arxiv.org/pdf/2602.04837',
        currentPage: 1,
      },
      selection: {
        id: 'sel:1',
        paperId: 'paper:selection-test',
        page: 3,
        text: '71.0% vs. 56.7% on SWE-bench Verified',
        createdAt: Date.now(),
      },
      draft: 'Explain these numbers',
    });

    render(<><Conversation /><Composer /></>);
    expect(screen.getByText('Selected text · Page 3')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Send message' }));

    expect(useAppStore.getState().selection).toBeNull();
    expect(screen.queryByText('Selected text · Page 3')).not.toBeInTheDocument();
    expect(screen.getByText('Page 3')).toBeInTheDocument();
    expect(screen.getByText('71.0% vs. 56.7% on SWE-bench Verified')).toBeInTheDocument();

    await waitFor(() => {
      expect(sentPayloads.some((item) => item.action === 'codex.chat')).toBe(true);
    });
    const chatPayload = sentPayloads.find((item) => item.action === 'codex.chat');
    expect(chatPayload?.question).toContain('Referenced excerpt from Page 3');
    expect(chatPayload?.question).toContain('71.0% vs. 56.7% on SWE-bench Verified');
    expect(chatPayload?.question).toContain('Explain these numbers');

    emitPortMessage?.({ ok: true, answer: 'GEA improves accuracy by 14.3 points [Page 3].' });
    expect(await screen.findByText(/GEA improves accuracy/)).toBeInTheDocument();
  });
});

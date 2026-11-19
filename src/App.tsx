import { ArrowDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppHeader } from './components/layout/AppHeader';
import { PaperHeader } from './components/paper/PaperHeader';
import { Conversation } from './components/chat/Conversation';
import { EmptyState, ReturningState } from './components/chat/EmptyState';
import { Composer } from './components/composer/Composer';
import { HistoryView } from './components/views/HistoryView';
import { SettingsView } from './components/views/SettingsView';
import { MemoryView } from './components/views/MemoryView';
import { OnboardingView } from './components/views/OnboardingView';
import { useAppStore } from './store/useAppStore';
import { useWorkspaceBootstrap } from './hooks/useWorkspaceBootstrap';
import { text } from './i18n';

function ChatScroll({ children }: { children: ReactNode }) {
  const { chatState, uiLanguage, messages } = useAppStore();
  const scrollRef = useRef<HTMLElement>(null);
  const [showLatest, setShowLatest] = useState(false);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const update = () => {
      const distance = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop;
      setShowLatest(chatState === 'conversation' && distance > 36);
    };
    const onScroll = () => update();
    scroll.addEventListener('scroll', onScroll, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    resizeObserver?.observe(scroll);
    if (scroll.firstElementChild) resizeObserver?.observe(scroll.firstElementChild);
    update();
    return () => {
      scroll.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
    };
  }, [chatState, messages.length]);

  const jumpToLatest = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    setShowLatest(false);
  };

  return <div className="chat-scroll-container">
    <main ref={scrollRef} className="chat-scroll">{children}</main>
    {showLatest && <button
      className="chat-latest-button"
      type="button"
      aria-label={text(uiLanguage, 'Jump to latest message', '跳转到最新消息')}
      title={text(uiLanguage, 'Jump to latest message', '跳转到最新消息')}
      onClick={jumpToLatest}
    ><ArrowDown size={16} strokeWidth={2.2} /></button>}
  </div>;
}

export function ChatWorkspace() {
  const { chatState, paper } = useAppStore();
  return <div className="panel-shell"><AppHeader /><PaperHeader /><ChatScroll>{chatState === 'conversation' ? <Conversation /> : chatState === 'empty' ? <EmptyState hasPaper={Boolean(paper)} /> : <ReturningState />}</ChatScroll><Composer /></div>;
}

export function WorkspaceSurface() {
  const { view, initialized } = useAppStore();
  if (view === 'settings') return <SettingsView />;
  if (!initialized) return <OnboardingView />;
  if (view === 'history') return <HistoryView />;
  if (view === 'memory') return <MemoryView />;
  return <ChatWorkspace />;
}

export function App() {
  useWorkspaceBootstrap({ detectPaper: true });
  return <WorkspaceSurface />;
}

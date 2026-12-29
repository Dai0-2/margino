import { Check } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { text } from '../../i18n';
import { API_MODEL_OPTIONS } from '../../config/apiModels';
import { discoverCodexModels } from '../../services/bridge';

export function ModelSelector({ close }: { close: () => void }) {
  const {
    model,
    providerMode,
    apiModels,
    codexModels: availableCodexModels,
    bridgeState,
    uiLanguage,
    setModel,
    setCodexModels,
  } = useAppStore();
  const [customModel, setCustomModel] = useState(model === 'ChatGPT via Codex' ? '' : model);
  const menu = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState('');
  useLayoutEffect(() => {
    const panel = menu.current!;
    const trigger = panel.previousElementSibling;
    if (!trigger) return;
    const container = trigger.closest('.panel-shell') || document.documentElement;
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      const width = Math.min(300, bounds.width - 16);
      panel.style.width = width + 'px';
      panel.style.left = Math.max(bounds.left + 8, Math.min(rect.right - width, bounds.right - width - 8)) + 'px';
      panel.style.bottom = window.innerHeight - rect.top + 6 + 'px';
      panel.style.maxHeight = Math.min(440, rect.top - bounds.top - 14) + 'px';
    };
    position();
    panel.showPopover();
    const observer = new ResizeObserver(position);
    observer.observe(container);
    observer.observe(trigger);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      panel.hidePopover();
    };
  }, []);
  useLayoutEffect(() => {
    menu.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [availableCodexModels, apiModels]);
  useEffect(() => {
    if (providerMode !== 'chatgpt' || bridgeState !== 'connected') return;
    let active = true;
    setStatus(text(uiLanguage, 'Loading models…', '正在获取模型…'));
    void discoverCodexModels().then((result) => {
      if (!active) return;
      if (result.ok && result.models?.length) {
        setCodexModels(result.models);
        setStatus('');
      } else {
        setStatus(result.error || text(uiLanguage, 'No models returned.', '未获取到模型列表。'));
      }
    }).catch(() => {
      if (active) setStatus(text(uiLanguage, 'Could not refresh models.', '无法刷新模型列表。'));

    });
    return () => {
      active = false;
    };
  }, [bridgeState, providerMode, setCodexModels, uiLanguage]);
  const selectableApiModels = [...new Set([
    model,
    ...(apiModels.length ? apiModels : API_MODEL_OPTIONS),
  ])]
    .filter((item) => item && item !== 'ChatGPT via Codex');
  const selectableCodexModels = [...new Set([
    'ChatGPT via Codex',
    ...availableCodexModels,
    model,
  ])].filter(Boolean);
  const selectCustomModel = () => {
    const value = customModel.trim();
    if (!value) return;
    setModel(value);
    close();
  };
  const options = providerMode === 'api' ? selectableApiModels : selectableCodexModels;
  return <div ref={menu} popover="manual" className="popover model-popover" role="dialog" aria-label={text(uiLanguage, 'Choose model', '选择模型')}>
    <div className="popover-title">{providerMode === 'api' ? 'API' : 'ChatGPT · Codex'}</div>
    {status && <div role="status" className="model-group-name">{status}</div>}
    <div className="model-group">
      {options.map((item) => <button key={item} aria-pressed={model === item} onClick={() => { setModel(item); close(); }}>
        <span>{item === 'ChatGPT via Codex'
          ? [text(uiLanguage, 'Auto', '自动'), availableCodexModels[0]].filter(Boolean).join(' · ')
          : item}</span>
        {model === item && <Check size={15} />}
      </button>)}
    </div>
    <div className="model-custom">
      <label htmlFor="paperflow-custom-model">{text(
        uiLanguage,
        providerMode === 'api' ? 'Custom API model ID' : 'Optional Codex model override',
        providerMode === 'api' ? '自定义 API 模型 ID' : '自定义 Codex 模型 ID',
      )}</label>
      <div>
        <input
          id="paperflow-custom-model"
          aria-label={text(uiLanguage, 'Custom model ID', '自定义模型 ID')}
          value={customModel}
          placeholder={providerMode === 'api' ? 'provider/model-id' : 'gpt-model-id'}
          onChange={(event) => setCustomModel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') selectCustomModel();
          }}
        />
        <button disabled={!customModel.trim()} onClick={selectCustomModel}>
          {text(uiLanguage, 'Use', '使用')}
        </button>
      </div>
    </div>
  </div>;
}

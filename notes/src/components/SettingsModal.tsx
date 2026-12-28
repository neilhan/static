import React, { useEffect, useState } from 'react';
import { fetchAvailableGeminiModels } from '../ai/gemini';
import { AppSettings } from '../core/types';

const GEMINI_MODEL_PRESETS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (Fast, Recommended)' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (Smarter, Slower)' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Fastest)' },
];

const TIMEZONE_PRESETS = [
  { id: '', label: 'Browser default' },
  { id: 'America/Vancouver', label: 'America/Vancouver (BC, Canada)' },
  { id: 'America/Edmonton', label: 'America/Edmonton (Mountain)' },
  { id: 'America/Toronto', label: 'America/Toronto (Eastern)' },
  { id: 'Asia/Shanghai', label: 'Asia/Shanghai (China)' },
  { id: 'UTC', label: 'UTC' },
];

type SettingsModalProps = {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [models, setModels] = useState(GEMINI_MODEL_PRESETS);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsMsg, setModelsMsg] = useState<string | null>(null);
  const isPreset = models.some((m) => m.id === draft.geminiModel);
  const [useCustomModel, setUseCustomModel] = useState<boolean>(!isPreset);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2>Settings</h2>
          <button type="button" className="btn-sm btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-section-title">GitHub Sync</div>
          <label className="field">
            <span>Owner / Repo</span>
            <div className="repo-row">
              <input
                type="text"
                value={draft.githubOwner}
                onChange={(e) => setDraft({ ...draft, githubOwner: e.target.value })}
                placeholder="owner"
              />
              <input
                type="text"
                value={draft.githubRepo}
                onChange={(e) => setDraft({ ...draft, githubRepo: e.target.value })}
                placeholder="repo"
              />
            </div>
          </label>

          <label className="field">
            <span>Fine-Grained PAT (Contents: Read &amp; Write)</span>
            <input
              type="password"
              value={draft.githubPat}
              onChange={(e) => setDraft({ ...draft, githubPat: e.target.value })}
              placeholder="github_pat_..."
            />
          </label>

          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={draft.autoSync}
              onChange={(e) => setDraft({ ...draft, autoSync: e.target.checked })}
            />
            <span>Auto-sync (15m pull, 5s push + on open)</span>
          </label>

          <div className="modal-section-title">Time &amp; Integrations</div>
          <label className="field">
            <span>Time Zone</span>
            <select
              value={draft.timeZone}
              onChange={(e) => setDraft({ ...draft, timeZone: e.target.value })}
            >
              {TIMEZONE_PRESETS.map((tz) => (
                <option key={tz.id || 'default'} value={tz.id}>
                  {tz.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span>Gemini API Key</span>
            <input
              type="password"
              value={draft.geminiApiKey}
              onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
              placeholder="AIza..."
            />
          </label>

          <label className="field">
            <span style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Gemini Model</span>
              <button
                type="button"
                className="btn-sm btn-ghost"
                disabled={loadingModels || !draft.geminiApiKey.trim()}
                onClick={() => {
                  setLoadingModels(true);
                  setModelsMsg(null);
                  void fetchAvailableGeminiModels(draft.geminiApiKey)
                    .then((fetched) => {
                      if (fetched.length > 0) {
                        setModels(fetched);
                        setUseCustomModel(false);
                        if (!fetched.some((m) => m.id === draft.geminiModel)) {
                          setDraft((d) => ({ ...d, geminiModel: fetched[0].id }));
                        }
                        setModelsMsg(`Loaded ${fetched.length} models`);
                      } else {
                        setModelsMsg('No models returned');
                      }
                    })
                    .catch((err) => {
                      setModelsMsg(err instanceof Error ? err.message : 'Failed');
                    })
                    .finally(() => setLoadingModels(false));
                }}
              >
                {loadingModels ? 'Loading…' : '↻ Check available'}
              </button>
            </span>
            <select
              value={useCustomModel ? '__custom__' : draft.geminiModel}
              onChange={(e) => {
                if (e.target.value === '__custom__') {
                  setUseCustomModel(true);
                } else {
                  setUseCustomModel(false);
                  setDraft({ ...draft, geminiModel: e.target.value });
                }
              }}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
              <option value="__custom__">Custom model ID…</option>
            </select>
            {modelsMsg && <span style={{ fontSize: '0.75rem' }}>{modelsMsg}</span>}
            {useCustomModel && (
              <input
                type="text"
                value={draft.geminiModel}
                onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                placeholder="e.g. gemini-4-hydrogen"
              />
            )}
          </label>

          <label className="field">
            <span>Google OAuth Client ID (Calendar)</span>
            <input
              type="text"
              value={draft.googleClientId}
              onChange={(e) => setDraft({ ...draft, googleClientId: e.target.value })}
              placeholder="xxxx.apps.googleusercontent.com"
            />
          </label>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-sm btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              onSave({
                ...draft,
                githubOwner: draft.githubOwner.trim(),
                githubRepo: draft.githubRepo.trim(),
                githubPat: draft.githubPat.trim(),
                geminiApiKey: draft.geminiApiKey.trim(),
                geminiModel: draft.geminiModel.trim(),
                googleClientId: draft.googleClientId.trim(),
              });
              onClose();
            }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
};

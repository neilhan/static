import React, { useRef, useState } from 'react';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { EditToolbar } from './EditToolbar';

export type InlineCreateAction = 'indent' | 'outdent' | 'up';

type InlineCreateInputProps = {
  placeholder?: string;
  canIndent?: boolean;
  canOutdent?: boolean;
  canMoveUp?: boolean;
  onSubmit: (
    title: string,
    body?: string,
    action?: InlineCreateAction,
    keepOpen?: boolean
  ) => void;
  onCancel: () => void;
};

export const InlineCreateInput: React.FC<InlineCreateInputProps> = ({
  placeholder = 'New item…',
  canIndent = false,
  canOutdent = false,
  canMoveUp = false,
  onSubmit,
  onCancel,
}) => {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const titleRef = useRef<HTMLInputElement | null>(null);

  const hasTitle = title.trim().length > 0;

  const commit = (action?: InlineCreateAction, keepOpen = false) => {
    const trimmed = title.trim();
    if (!trimmed) {
      onCancel();
      return;
    }
    onSubmit(trimmed, body.trim() || undefined, action, keepOpen);
    if (keepOpen) {
      setTitle('');
      setBody('');
      setShowDetails(false);
      requestAnimationFrame(() => {
        titleRef.current?.focus();
      });
    }
  };

  return (
    <div className="inline-create-block">
      <input
        ref={titleRef}
        type="text"
        className="inline-title-input"
        placeholder={placeholder}
        value={title}
        autoFocus
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            e.preventDefault();
            if (!hasTitle) return;
            if (e.shiftKey && canOutdent) commit('outdent', false);
            else if (!e.shiftKey && canIndent) commit('indent', false);
            return;
          }
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            setShowDetails(true);
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(undefined, true);
            return;
          }
          if (e.key === 'Escape') {
            onCancel();
          }
        }}
        onBlur={() => {
          if (!showDetails) commit(undefined, false);
        }}
      />

      {showDetails && (
        <AutoGrowTextarea
          className="inline-details-editor"
          rows={2}
          autoFocus
          placeholder="Add details..."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onBlur={() => commit(undefined, false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
      )}

      <EditToolbar
        canOutdent={hasTitle && canOutdent}
        canIndent={hasTitle && canIndent}
        canMoveUp={hasTitle && canMoveUp}
        canMoveDown={false}
        onOutdent={() => commit('outdent', false)}
        onIndent={() => commit('indent', false)}
        onMoveUp={() => commit('up', false)}
        onMoveDown={() => {}}
      />
    </div>
  );
};

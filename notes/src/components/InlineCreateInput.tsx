import React, { useState } from 'react';
import { AutoGrowTextarea } from './AutoGrowTextarea';
import { EditToolbar } from './EditToolbar';

export type InlineCreateAction = 'indent' | 'outdent' | 'up';

type InlineCreateInputProps = {
  placeholder?: string;
  canIndent?: boolean;
  canOutdent?: boolean;
  canMoveUp?: boolean;
  onSubmit: (title: string, body?: string, action?: InlineCreateAction) => void;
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

  const hasTitle = title.trim().length > 0;

  const commit = (action?: InlineCreateAction) => {
    const trimmed = title.trim();
    if (!trimmed) {
      onCancel();
      return;
    }
    onSubmit(trimmed, body.trim() || undefined, action);
  };

  return (
    <div className="inline-create-block">
      <input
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
            if (e.shiftKey && canOutdent) commit('outdent');
            else if (!e.shiftKey && canIndent) commit('indent');
            return;
          }
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            setShowDetails(true);
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
          if (e.key === 'Escape') {
            onCancel();
          }
        }}
        onBlur={() => {
          if (!showDetails) commit();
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
          onBlur={() => commit()}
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
        onOutdent={() => commit('outdent')}
        onIndent={() => commit('indent')}
        onMoveUp={() => commit('up')}
        onMoveDown={() => {}}
      />
    </div>
  );
};

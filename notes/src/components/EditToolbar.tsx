import React from 'react';

type EditToolbarProps = {
  canOutdent: boolean;
  canIndent: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onOutdent: () => void;
  onIndent: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
};

export const EditToolbar: React.FC<EditToolbarProps> = ({
  canOutdent,
  canIndent,
  canMoveUp,
  canMoveDown,
  onOutdent,
  onIndent,
  onMoveUp,
  onMoveDown,
}) => (
  <div className="edit-toolbar" role="toolbar" aria-label="Edit item position">
    <button
      type="button"
      className="edit-tool-btn"
      disabled={!canOutdent}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onOutdent}
      title="Outdent (Shift+Tab)"
      aria-label="Outdent"
    >
      ⇤
    </button>
    <button
      type="button"
      className="edit-tool-btn"
      disabled={!canIndent}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onIndent}
      title="Indent (Tab)"
      aria-label="Indent"
    >
      ⇥
    </button>
    <button
      type="button"
      className="edit-tool-btn"
      disabled={!canMoveUp}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onMoveUp}
      title="Move up"
      aria-label="Move up"
    >
      ↑
    </button>
    <button
      type="button"
      className="edit-tool-btn"
      disabled={!canMoveDown}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onMoveDown}
      title="Move down"
      aria-label="Move down"
    >
      ↓
    </button>
  </div>
);

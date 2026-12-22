import React, { useState } from 'react';
import { Button, Spinner, Content, TextArea, TextInput, ContentVariants } from '@patternfly/react-core';
import PencilAltIcon from '@patternfly/react-icons/dist/js/icons/pencil-alt-icon';
import CopyToClipboard from './CopyToClipboard';

import './editable-text.css';

const EditableText: React.FC<{
  ['aria-label']?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  componentType?: 'Password' | 'TextArea' | 'TextInput';
  updating?: boolean;
  value: string;
}> = ({ 'aria-label': ariaLabel, componentType, onChange, placeholder, updating, value }) => {
  const [editing, setEditing] = useState(false);
  const [editedValue, setEditedValue] = useState(value || '');

  function abortEditing(): void {
    setEditedValue(value);
    setEditing(false);
  }

  function beginEditing(): void {
    setEditedValue(value);
    if (!updating) {
      setEditing(true);
    }
  }

  function finishEditing(): void {
    onChange(editedValue ? editedValue.trim() : '');
    setEditing(false);
  }

  function onKeyUp(event: React.KeyboardEvent): void {
    if (event.key === 'Enter') {
      finishEditing();
    } else if (event.key === 'Escape') {
      abortEditing();
    }
  }

  if (editing) {
    if (componentType === 'TextArea') {
      return (
        <TextArea
          autoFocus
          aria-label={ariaLabel}
          className="editable-text-area"
          onBlur={() => finishEditing()}
          onChange={(_event, v) => setEditedValue(v)}
          onKeyUp={onKeyUp}
          value={editedValue}
        />
      );
    }
    return (
      <TextInput
        autoFocus
        aria-label={ariaLabel}
        className={`editable-text-input${componentType === 'Password' ? ' editable-text-input--password' : ''}`}
        onBlur={() => finishEditing()}
        onChange={(_event, v) => setEditedValue(v)}
        onKeyUp={onKeyUp}
        type="text"
        value={editedValue}
      />
    );
  }
  if (componentType === 'Password') {
    return (
      <div className="editable-text-password">
        <Content
          component={ContentVariants.p}
          className={value ? 'editable-text-value' : 'editable-text-placeholder'}
          onClick={beginEditing}
        >
          {value ? '********' : '- none -'}
          <Button
            onClick={beginEditing}
            variant="link"
            style={{ padding: 0 }}
            icon={updating ? <Spinner size="sm" /> : <PencilAltIcon />}
          />
        </Content>
        {value ? <CopyToClipboard text={value} label="Copy access password" variant="icon" /> : null}
      </div>
    );
  }
  return (
    <Content
      component={ContentVariants.p}
      className={value ? 'editable-text-value' : 'editable-text-placeholder'}
      onClick={beginEditing}
    >
      {value || placeholder || ''}
      <Button
        onClick={beginEditing}
        variant="link"
        style={{ padding: 0 }}
        icon={updating ? <Spinner size="sm" /> : <PencilAltIcon />}
      />
    </Content>
  );
};

export default EditableText;

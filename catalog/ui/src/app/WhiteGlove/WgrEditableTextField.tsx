import React, { useEffect, useRef, useState } from 'react';
import { TextArea, TextInput } from '@patternfly/react-core';
import useDebounce from '@app/utils/useDebounce';

/**
 * Text field for a WhiteGloveRequest spec value that saves while the user types.
 *
 * The field edits a local draft and saves it after `delay` ms without typing. Values
 * from the server (the request is polled) are only adopted while the user is not
 * editing and no save is pending, so polling and in-flight saves never overwrite or
 * drop what is being typed. There is no length limit.
 */
const WgrEditableTextField: React.FC<{
  id: string;
  value: string;
  onSave: (value: string) => unknown;
  isDisabled?: boolean;
  multiline?: boolean;
  placeholder?: string;
  rows?: number;
  className?: string;
  delay?: number;
}> = ({ id, value, onSave, isDisabled = false, multiline = false, placeholder, rows, className, delay = 1000 }) => {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const focusedRef = useRef(false);
  const dirtyRef = useRef(false);

  const debouncedSave = useDebounce(async (v: string) => {
    try {
      await onSave(v);
    } finally {
      // Edits made while this save was in flight keep the field dirty until their own save.
      if (draftRef.current === v) dirtyRef.current = false;
    }
  }, delay);

  useEffect(() => {
    if (focusedRef.current || dirtyRef.current) return;
    // Adopt server updates only while the user is not editing, so in-progress typing is never discarded.
    draftRef.current = value;
    setDraft(value);
  }, [value]);

  function handleChange(v: string) {
    draftRef.current = v;
    dirtyRef.current = true;
    setDraft(v);
    debouncedSave(v).catch((error) => console.error(`Failed to save ${id}:`, error));
  }

  const commonProps = {
    id,
    className,
    placeholder,
    isDisabled,
    value: draft,
    onFocus: () => {
      focusedRef.current = true;
    },
    onBlur: () => {
      focusedRef.current = false;
    },
  };

  return multiline ? (
    <TextArea {...commonProps} rows={rows} autoResize onChange={(_e, v) => handleChange(v)} />
  ) : (
    <TextInput {...commonProps} onChange={(_e, v) => handleChange(v)} />
  );
};

export default WgrEditableTextField;

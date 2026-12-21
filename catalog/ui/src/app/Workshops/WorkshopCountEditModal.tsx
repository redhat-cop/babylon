import React, { useEffect, useId, useState } from 'react';
import { Form, FormGroup, FormHelperText, HelperText, HelperTextItem, NumberInput } from '@patternfly/react-core';
import Modal, { useModal } from '@app/Modal/Modal';

/*
 * Edits a workshop count in a modal. The count is only submitted when the user
 * confirms, so intermediate values from clicking +/- are never saved.
 */
const WorkshopCountEditModal: React.FC<{
  isOpen: boolean;
  label: string;
  value: number;
  min: number;
  max: number;
  onConfirm: (value: number) => Promise<void> | void;
  onClose: () => void;
}> = ({ isOpen, label, value, min, max, onConfirm, onClose }) => {
  const [modalRef, openModal] = useModal();
  const [inputText, setInputText] = useState(String(value));
  const errorId = useId();
  const inputId = useId();

  useEffect(() => {
    if (isOpen) {
      // eslint-disable-next-line @eslint-react/set-state-in-effect -- resets the edit buffer to the saved count each time the modal is opened, together with the imperative openModal() call
      setInputText(String(value));
      openModal();
    }
  }, [isOpen, value, openModal]);

  const parsed = inputText.trim() ? Number(inputText) : NaN;
  const isValid = Number.isInteger(parsed) && parsed >= min && parsed <= max;
  const error = isValid ? null : `Enter a whole number of at least ${min} and no more than ${max}.`;
  const numericValue = Number.isFinite(parsed) ? parsed : value;

  function step(delta: number) {
    const next = Math.min(max, Math.max(min, Math.round(numericValue) + delta));
    setInputText(String(next));
  }

  return (
    <Modal
      ref={modalRef}
      title={`Edit ${label}`}
      confirmText="Save"
      isDisabled={!isValid || parsed === value}
      onConfirm={() => onConfirm(parsed)}
      onClose={onClose}
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <FormGroup label={label} fieldId={inputId}>
          <NumberInput
            min={min}
            max={max}
            value={inputText === '' ? '' : numericValue}
            inputName={inputId}
            inputAriaLabel={label}
            validated={error ? 'error' : 'default'}
            inputProps={{ id: inputId, 'aria-describedby': error ? errorId : undefined }}
            onMinus={() => step(-1)}
            onPlus={() => step(1)}
            onChange={(event: React.FormEvent<HTMLInputElement>) => setInputText(event.currentTarget.value)}
          />
          <FormHelperText>
            <HelperText>
              {error ? (
                <HelperTextItem id={errorId} variant="error">
                  {error}
                </HelperTextItem>
              ) : (
                <HelperTextItem>
                  Current value: {value}. The change is applied when you click Save.
                </HelperTextItem>
              )}
            </HelperText>
          </FormHelperText>
        </FormGroup>
      </Form>
    </Modal>
  );
};

export default WorkshopCountEditModal;

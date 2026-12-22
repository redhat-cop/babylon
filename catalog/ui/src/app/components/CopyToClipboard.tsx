import React, { useCallback, useEffect, useState } from 'react';
import CopyIcon from '@patternfly/react-icons/dist/js/icons/copy-icon';
import CheckCircleIcon from '@patternfly/react-icons/dist/js/icons/check-circle-icon';
import { Button, TextArea, Tooltip } from '@patternfly/react-core';

const CopyToClipboard: React.FC<{
  text: string;
  /** Accessible name for the copy button. Never include the copied value. */
  label?: string;
  /** "textarea" keeps the original text area + button layout; "icon" renders only the button. */
  variant?: 'textarea' | 'icon';
  className?: string;
}> = ({ text, label = 'Copy to clipboard', variant = 'textarea', className }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(
    async (event: React.MouseEvent<HTMLButtonElement>) => {
      // Copy buttons are often nested inside clickable rows/links containers.
      event.stopPropagation();
      await navigator.clipboard.writeText(text);
      setCopied(true);
    },
    [text],
  );

  useEffect(() => {
    let timer = null;
    if (copied) {
      timer = setTimeout(setCopied, 2000, false);
    }
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copyButton = (
    <Tooltip position="bottom" content={<div>{copied ? 'Copied' : label}</div>}>
      <Button
        icon={copied ? <CheckCircleIcon /> : <CopyIcon />}
        variant="control"
        aria-label={label}
        className={className}
        onClick={handleCopy}
        style={{
          maxHeight: '36px',
          marginTop: 'auto',
        }}
      />
    </Tooltip>
  );

  if (variant === 'icon') {
    return copyButton;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'row' }}>
      <TextArea type="text" readOnlyVariant="default" value={text} aria-label={label} autoResize={true} />
      {copyButton}
    </div>
  );
};

export default CopyToClipboard;

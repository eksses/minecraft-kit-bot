import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Modal } from './index.jsx';

export function useConfirm() {
  const [request, setRequest] = useState(null);
  const resolveRef = useRef(null);

  const settle = useCallback((confirmed) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    setRequest(null);
    resolve?.(confirmed);
  }, []);

  const confirm = useCallback((options) => new Promise((resolve) => {
    resolveRef.current?.(false);
    resolveRef.current = resolve;
    setRequest({
      title: options?.title || 'Are you sure?',
      message: options?.message || 'This action cannot be undone.',
      confirmLabel: options?.confirmLabel || 'Confirm',
      cancelLabel: options?.cancelLabel || 'Cancel',
    });
  }), []);

  useEffect(() => () => resolveRef.current?.(false), []);

  const dialog = request ? (
    <Modal isOpen onClose={() => settle(false)} title={request.title} size="sm">
      <p className="text-sm leading-relaxed text-mdb-text-secondary">{request.message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={() => settle(false)}>{request.cancelLabel}</Button>
        <Button variant="danger" onClick={() => settle(true)}>{request.confirmLabel}</Button>
      </div>
    </Modal>
  ) : null;

  return { confirm, dialog };
}

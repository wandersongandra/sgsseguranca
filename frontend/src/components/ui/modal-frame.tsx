'use client';

import {
  createContext,
  useEffect,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ModalFrameProps {
  isOpen: boolean;
  onClose: () => void;
  children: ReactNode;
  shellClassName?: string;
  overlayClassName?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

interface ModalHeaderProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  onClose?: () => void;
  className?: string;
}

interface ModalSectionProps {
  children: ReactNode;
  className?: string;
}

// Radix owns the title and description ids: ModalHeader renders the visible
// heading and description as Dialog.Title / Dialog.Description, so the dialog
// is labelled and described exactly once.
const ModalFrameContext = createContext(false);

function useModalFrameGuard() {
  if (!useContext(ModalFrameContext)) {
    throw new Error('Modal components must be used within ModalFrame.');
  }
}

export function ModalFrame({
  isOpen,
  onClose,
  children,
  shellClassName,
  overlayClassName,
  initialFocusRef,
}: ModalFrameProps) {
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [isOpen]);

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={cn('ds-modal-overlay z-[100]', overlayClassName)} />
        <ModalFrameContext.Provider value>
          <Dialog.Content
            aria-modal="true"
            className={cn('ds-modal-shell max-h-[calc(100dvh-2rem)]', shellClassName)}
            onCloseAutoFocus={(event) => {
              const restoreTarget = restoreFocusRef.current;

              if (!restoreTarget || !document.contains(restoreTarget)) {
                return;
              }

              event.preventDefault();
              restoreTarget.focus();
            }}
            onOpenAutoFocus={(event) => {
              if (!initialFocusRef?.current) {
                return;
              }

              event.preventDefault();
              initialFocusRef.current.focus();
            }}
          >
            {children}
          </Dialog.Content>
        </ModalFrameContext.Provider>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ModalHeader({ title, description, icon, onClose, className }: ModalHeaderProps) {
  useModalFrameGuard();

  return (
    <div className={cn('ds-modal-header', className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon ? <div className="ds-modal-header__icon">{icon}</div> : null}
        <div className="min-w-0">
          <Dialog.Title asChild>
            <h2 className="text-lg font-semibold text-[var(--ds-color-text-primary)]">{title}</h2>
          </Dialog.Title>
          {description ? (
            <Dialog.Description asChild>
              <p className="mt-1 text-sm text-[var(--ds-color-text-secondary)]">{description}</p>
            </Dialog.Description>
          ) : null}
        </div>
      </div>
      {onClose ? (
        <Dialog.Close asChild>
          <button type="button" className="ds-modal-close" aria-label="Fechar modal">
            <X className="h-5 w-5" />
          </button>
        </Dialog.Close>
      ) : null}
    </div>
  );
}

export function ModalBody({ children, className }: ModalSectionProps) {
  return <div className={cn('ds-modal-body', className)}>{children}</div>;
}

export function ModalFooter({ children, className }: ModalSectionProps) {
  return <div className={cn('ds-modal-footer', className)}>{children}</div>;
}

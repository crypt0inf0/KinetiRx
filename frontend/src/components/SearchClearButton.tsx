import React from 'react';
import { X } from 'lucide-react';

interface SearchClearButtonProps {
  value: string;
  onClear: () => void;
  ariaLabel?: string;
}

export const SearchClearButton: React.FC<SearchClearButtonProps> = ({
  value,
  onClear,
  ariaLabel = 'Clear search',
}) => {
  if (!value) return null;

  return (
    <button
      type="button"
      onMouseDown={event => event.preventDefault()}
      onClick={onClear}
      aria-label={ariaLabel}
      title={ariaLabel}
      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-text-muted hover:text-text hover:bg-surface-elevated transition cursor-pointer"
    >
      <X className="w-3.5 h-3.5" />
    </button>
  );
};

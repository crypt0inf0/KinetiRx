import React, { useEffect, useState } from 'react';
import { Plus, Tags, Trash2, X } from 'lucide-react';
import { MedicinePackType } from '../../types';
import { Setter } from '../../hooks/useSyncedResource';

interface ManageMedicinePackTypesModalProps {
  isOpen: boolean;
  onClose: () => void;
  packTypes: MedicinePackType[];
  setPackTypes: Setter<MedicinePackType[]>;
}

export const ManageMedicinePackTypesModal: React.FC<ManageMedicinePackTypesModalProps> = ({
  isOpen,
  onClose,
  packTypes,
  setPackTypes,
}) => {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (isOpen) setNewName('');
  }, [isOpen]);

  if (!isOpen) return null;

  const duplicateName = packTypes.some(item => item.name.toLowerCase() === newName.trim().toLowerCase());

  const handleAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name || duplicateName) return;
    setPackTypes(prev => [...prev, { id: 'PACK-' + Date.now(), name }].sort((a, b) => a.name.localeCompare(b.name)));
    setNewName('');
  };

  const handleDelete = (packType: MedicinePackType) => {
    if (packTypes.length <= 1) return;
    if (!confirm(`Remove "${packType.name}"? Existing stock keeps its saved pack value.`)) return;
    setPackTypes(prev => prev.filter(item => item.id !== packType.id));
  };

  return (
    <div className="fixed inset-0 bg-[var(--color-overlay)] backdrop-blur-md z-50 flex items-center justify-center p-4">
      <div className="glass-panel rounded-3xl max-w-md w-full p-6 space-y-4 text-xs text-text max-h-[90vh] overflow-y-auto animate-in zoom-in-95">
        <div className="flex justify-between items-center border-b border-border pb-3">
          <h3 className="text-sm font-bold text-text flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center text-primary">
              <Tags className="w-4 h-4" />
            </div>
            <span>Manage Pack Types</span>
          </h3>
          <button onClick={onClose} className="text-text-muted hover:text-text p-1 rounded-lg transition cursor-pointer" title="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-text-muted">Choose which pack types appear when adding medicine stock.</p>

        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          {packTypes.map(packType => (
            <div key={packType.id} className="flex items-center gap-2 p-2 bg-surface border border-border rounded-xl">
              <span className="flex-1 font-medium text-text">{packType.name}</span>
              <button
                onClick={() => handleDelete(packType)}
                disabled={packTypes.length <= 1}
                className="text-text-muted hover:text-danger p-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title={packTypes.length <= 1 ? 'At least one pack type is required' : 'Remove'}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleAdd} className="flex items-center gap-2 pt-3 border-t border-border">
          <input
            value={newName}
            onChange={event => setNewName(event.target.value)}
            placeholder="e.g. Cartridge"
            className="flex-1 p-2.5 bg-surface border border-border rounded-xl text-text placeholder:text-text-muted outline-none focus:border-primary focus:bg-bg"
          />
          <button
            type="submit"
            disabled={!newName.trim() || duplicateName}
            className="px-4 py-2 bg-primary hover:bg-primary-hover text-primary-foreground font-bold rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Plus className="w-4 h-4" />
            <span>Add</span>
          </button>
        </form>
      </div>
    </div>
  );
};
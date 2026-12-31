import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, Edit2, Trash2, X, AlertTriangle } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { auth, db } from '../firebase';
import { collection, addDoc, updateDoc, deleteDoc, doc } from 'firebase/firestore';

interface StockGroupMaster {
  id?: string;
  name: string;
  alias?: string;
  parentGroup: string; // 'Primary' or another group name
  companyId: string;
  createdBy: string;
  createdAt: string;
}

export default function StockGroups() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const mode = searchParams.get('mode') || 'list'; // 'create' or 'list'
  const action = searchParams.get('action');

  const [stockGroups, setStockGroups] = useState<StockGroupMaster[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<StockGroupMaster | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const [formData, setFormData] = useState({
    name: '',
    alias: '',
    parentGroup: 'Primary'
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const firstInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (action === 'create' || mode === 'create') {
      setEditingId(null);
      setFormData({ name: '', alias: '', parentGroup: 'Primary' });
      setIsModalOpen(true);
    }
  }, [action, mode]);

  useEffect(() => {
    if (!activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubscribe = dataService.onSnapshotCollection<StockGroupMaster>(
      'stockGroups',
      conditions,
      (fetched) => {
        setStockGroups(fetched);
      },
      (err) => {
        if (err?.code === 'permission-denied') return;
        console.error('Error loading stock groups:', err);
      }
    );
    return () => unsubscribe();
  }, [activeCompany?.id]);

  useEffect(() => {
    if (isModalOpen) {
      setTimeout(() => firstInputRef.current?.focus(), 100);
    }
  }, [isModalOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const activeUid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!activeCompany?.id || !activeUid) return;
    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      toast.error('Stock group name cannot be empty');
      return;
    }

    const duplicate = stockGroups.some(g => g.name.trim().toLowerCase() === trimmedName.toLowerCase() && g.id !== editingId);
    if (duplicate) {
      toast.error('Stock group with this name already exists');
      return;
    }

    try {
      setSaving(true);
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (editingId) {
        const updatePayload = {
          name: trimmedName,
          alias: formData.alias.trim(),
          parentGroup: formData.parentGroup
        };
        if (useLocalStore) {
          await dataService.updateDocument('stockGroups', editingId, updatePayload);
        } else {
          await updateDoc(doc(db, 'stockGroups', editingId), updatePayload);
        }
        toast.success('Stock Group updated successfully');
      } else {
        const newPayload = {
          name: trimmedName,
          alias: formData.alias.trim(),
          parentGroup: formData.parentGroup,
          companyId: activeCompany.id,
          createdBy: activeUid,
          createdAt: new Date().toISOString()
        };
        if (useLocalStore) {
          await dataService.addDocument('stockGroups', newPayload);
        } else {
          await addDoc(collection(db, 'stockGroups'), newPayload);
        }
        toast.success('Stock Group created successfully');
      }
      setIsModalOpen(false);
      setEditingId(null);
      setFormData({ name: '', alias: '', parentGroup: 'Primary' });
    } catch (err: any) {
      console.error('Error saving stock group:', err);
      toast.error('Failed to save stock group: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (group: StockGroupMaster) => {
    setEditingId(group.id || null);
    setFormData({
      name: group.name,
      alias: group.alias || '',
      parentGroup: group.parentGroup || 'Primary'
    });
    setIsModalOpen(true);
  };

  const handleDelete = async (group: StockGroupMaster) => {
    if (!group.id) return;
    if (group.name === 'Primary') {
      toast.error('Cannot delete default Primary group');
      return;
    }
    try {
      setSaving(true);
      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument('stockGroups', group.id);
      } else {
        await deleteDoc(doc(db, 'stockGroups', group.id));
      }
      toast.success('Stock Group deleted successfully');
      setDeletingGroup(null);
    } catch (err: any) {
      console.error('Error deleting stock group:', err);
      toast.error('Failed to delete stock group: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen || deletingGroup) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsModalOpen(false);
          setDeletingGroup(null);
        }
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.min(prev + 1, stockGroups.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        if (stockGroups[selectedIndex]) {
          handleEdit(stockGroups[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/');
        }
      } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.altKey) {
        setEditingId(null);
        setFormData({ name: '', alias: '', parentGroup: 'Primary' });
        setIsModalOpen(true);
      }
    };

    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen || deletingGroup) return;
      ev.preventDefault();
      setEditingId(null);
      setFormData({ name: '', alias: '', parentGroup: 'Primary' });
      setIsModalOpen(true);
    };

    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen) {
        ev.preventDefault();
        void handleSubmit({ preventDefault: () => {} } as unknown as React.FormEvent);
      }
    };

    window.addEventListener('tally-alt-c', onAltC);
    window.addEventListener('tally-ctrl-a', onCtrlA);
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('tally-alt-c', onAltC);
      window.removeEventListener('tally-ctrl-a', onCtrlA);
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [isModalOpen, deletingGroup, selectedIndex, stockGroups, navigate, formData, editingId]);

  return (
    <div 
      ref={containerRef}
      tabIndex={0}
      className="flex flex-col space-y-3 outline-none font-sans text-slate-800 select-none"
    >
      {/* Classic Header Bar */}
      <div className="bg-[#0c2038] text-white h-10 rounded-[3px] border border-slate-800 flex items-center px-3.5 text-xs font-medium shrink-0 justify-between gap-2">
        <div className="flex items-center gap-2">
          <button 
            onClick={() => navigate(-1)} 
            className="bg-white/10 hover:bg-white/20 px-2 py-1 rounded-[3px] text-white text-xs font-bold flex items-center gap-1 border border-white/20 cursor-pointer"
            title="Back (Esc)"
          >
            <ArrowLeft size={13} />
            <span>Esc</span>
          </button>
          <span className="px-2 py-0.5 bg-[#0f766e] text-white rounded-[3px] text-[11px] font-bold uppercase tracking-wide">
            Stock Groups
          </span>
        </div>
        <div className="flex-1 text-center font-bold text-xs text-white truncate">
          {activeCompany?.name || 'Smart Accounting'}
        </div>
        <div className="flex items-center font-mono text-[11px] text-slate-300 tabular-nums shrink-0">
          <span>{format(new Date(), 'd-MMM-yyyy')}</span>
        </div>
      </div>

      <div className="flex flex-col items-center">
        <div className="w-full max-w-3xl bg-white border border-slate-300 rounded-[3px] overflow-hidden flex flex-col">
          <div className="bg-[#f8fafc] border-b-2 border-[#0c2038] text-[#0c2038] px-4 py-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider">
            <span>List of Stock Groups ({stockGroups.length})</span>
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setFormData({ name: '', alias: '', parentGroup: 'Primary' });
                setIsModalOpen(true);
              }}
              className="px-3 py-1 bg-[#0f766e] hover:bg-[#0d625c] text-white rounded-[3px] text-xs font-bold normal-case flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={13} />
              <span>Create Stock Group</span>
            </button>
          </div>

          <div className="p-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <span>Use <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono text-[#0f2942]">↑</kbd> <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono text-[#0f2942]">↓</kbd> to navigate, <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono text-[#0f2942]">Enter</kbd> to edit, <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono text-[#0f2942]">C</kbd> to create</span>
            <span className="font-bold text-[#0f2942]">Primary Stock Group Category</span>
          </div>

          <div className="overflow-x-auto flex-1 min-h-[280px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider border-b border-slate-200">
                  <th className="py-3 px-4">#</th>
                  <th className="py-3 px-4">Stock Group Name</th>
                  <th className="py-3 px-4">Alias</th>
                  <th className="py-3 px-4">Parent Group</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockGroups.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-12 text-center text-slate-500">
                      <div className="flex flex-col items-center gap-2">
                        <span>No stock groups found. Default Primary group active.</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(null);
                            setFormData({ name: '', alias: '', parentGroup: 'Primary' });
                            setIsModalOpen(true);
                          }}
                          className="px-4 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg font-extrabold text-xs cursor-pointer"
                        >
                          + Create First Stock Group
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  stockGroups.map((g, idx) => {
                    const isSelected = selectedIndex === idx;
                    return (
                      <tr 
                        key={g.id || idx}
                        onClick={() => setSelectedIndex(idx)}
                        className={`cursor-pointer transition-colors ${isSelected ? 'bg-blue-50 font-semibold' : 'hover:bg-slate-50'}`}
                      >
                        <td className="py-3 px-4 font-mono text-slate-400">{idx + 1}</td>
                        <td className="py-3 px-4 font-bold text-[#0f2942]">{g.name}</td>
                        <td className="py-3 px-4 text-slate-500">{g.alias || '—'}</td>
                        <td className="py-3 px-4 text-slate-600 font-medium">{g.parentGroup || 'Primary'}</td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleEdit(g); }}
                              className="p-1 rounded bg-blue-100 text-blue-700 hover:bg-blue-200"
                              title="Edit"
                            >
                              <Edit2 size={13} />
                            </button>
                            {g.name !== 'Primary' && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setDeletingGroup(g); }}
                                className="p-1 rounded bg-rose-100 text-rose-700 hover:bg-rose-200"
                                title="Delete"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
            <span className="tabular-nums">{stockGroups.length} stock groups registered</span>
            <span>Esc · Back</span>
          </div>
        </div>
      </div>

      {/* Stock Group Form Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-md overflow-hidden shadow-2xl rounded-xl font-sans">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">{editingId ? 'Edit Stock Group' : 'Create Stock Group'}</h2>
              <button onClick={() => setIsModalOpen(false)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer">
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Stock Group Name *</label>
                <input
                  type="text"
                  required
                  ref={firstInputRef}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Electronics, Apparels, Raw Materials"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Alias (Optional)</label>
                <input
                  type="text"
                  value={formData.alias}
                  onChange={(e) => setFormData({ ...formData, alias: e.target.value })}
                  placeholder="Short name or code"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Under Parent Group</label>
                <select
                  value={formData.parentGroup}
                  onChange={(e) => setFormData({ ...formData, parentGroup: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="Primary">Primary</option>
                  {stockGroups
                    .filter(g => g.name !== formData.name)
                    .map(g => (
                      <option key={g.id || g.name} value={g.name}>{g.name}</option>
                    ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold rounded-lg text-xs shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save Stock Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingGroup && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-300" />
                <span>Delete Stock Group</span>
              </h3>
              <button onClick={() => setDeletingGroup(null)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5">
              <p className="text-slate-600 text-sm mb-6">
                Are you sure you want to delete stock group &quot;{deletingGroup.name}&quot;?
              </p>
              <div className="flex gap-3 justify-end">
                <button
                  onClick={() => setDeletingGroup(null)}
                  disabled={saving}
                  className="px-4 py-2 border border-slate-300 bg-slate-100 rounded-lg font-bold text-slate-700 hover:bg-slate-200 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleDelete(deletingGroup)}
                  disabled={saving}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={14} />
                  <span>Delete</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, Edit2, Trash2, X, AlertTriangle } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { dataService } from '../services/dataService';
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
    if (!activeCompany?.id || !auth.currentUser?.uid) return;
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
      if (editingId) {
        await updateDoc(doc(db, 'stockGroups', editingId), {
          name: trimmedName,
          alias: formData.alias.trim(),
          parentGroup: formData.parentGroup
        });
        toast.success('Stock Group updated successfully');
      } else {
        await addDoc(collection(db, 'stockGroups'), {
          name: trimmedName,
          alias: formData.alias.trim(),
          parentGroup: formData.parentGroup,
          companyId: activeCompany.id,
          createdBy: auth.currentUser.uid,
          createdAt: new Date().toISOString()
        });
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
      await deleteDoc(doc(db, 'stockGroups', group.id));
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

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isModalOpen, deletingGroup, selectedIndex, stockGroups, navigate]);

  return (
    <div 
      ref={containerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-[#e8eef5] overflow-hidden outline-none font-sans text-slate-800 select-none"
    >
      {/* Top Executive Header */}
      <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white h-10 flex items-center px-4 text-xs font-medium shrink-0 justify-between shadow-sm">
        <div className="flex items-center space-x-4">
          <span className="font-bold text-amber-300 uppercase tracking-wider">
            Stock Group Master
          </span>
        </div>
        <div className="flex-1 text-center font-bold text-sm text-white">
          {activeCompany?.name || 'Smart Accounting'}
        </div>
        <div className="flex items-center space-x-4 font-mono text-xs text-sky-200 tabular-nums">
          <span>{format(new Date(), 'd-MMM-yyyy')}</span>
        </div>
      </div>

      <div className="flex-1 p-6 overflow-y-auto flex flex-col items-center">
        <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-md overflow-hidden flex flex-col">
          <div className="bg-[#0f2942] text-white px-6 py-3.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider">
            <span className="text-amber-300">List of Stock Groups ({stockGroups.length})</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setFormData({ name: '', alias: '', parentGroup: 'Primary' });
                  setIsModalOpen(true);
                }}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <Plus size={14} />
                <span>+ Create Stock Group</span>
              </button>
              <button 
                onClick={() => navigate(-1)} 
                className="hover:bg-white/15 px-2.5 py-1.5 rounded-md text-white text-xs flex items-center gap-1 border border-white/20 cursor-pointer"
                title="Back (Esc)"
              >
                <ArrowLeft size={13} />
                <span>Esc</span>
              </button>
            </div>
          </div>

          <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
            <span>Use <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono">↑</kbd> <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono">↓</kbd> to navigate, <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono">Enter</kbd> to edit, <kbd className="bg-white px-1.5 py-0.5 border border-slate-300 rounded font-bold font-mono">C</kbd> to create</span>
            <span className="font-semibold text-slate-700">Primary Stock Group Category</span>
          </div>

          <div className="overflow-x-auto flex-1 min-h-[300px]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-600 font-bold border-b border-slate-200">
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
                          className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-bold text-xs"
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
        </div>
      </div>

      {/* Stock Group Form Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-md overflow-hidden shadow-2xl rounded-xl font-sans">
            <div className="px-6 py-4 bg-gradient-to-r from-[#0f2942] to-[#0f4c5c] text-white border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-wide">{editingId ? 'Edit Stock Group' : 'Create Stock Group'}</h2>
              <button onClick={() => setIsModalOpen(false)} className="p-1.5 rounded-lg hover:bg-white/15 text-white cursor-pointer">
                <X size={18} />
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
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs shadow-sm cursor-pointer disabled:opacity-50"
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
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center space-x-3 text-red-600 mb-4">
              <div className="p-2 bg-red-50 rounded-lg">
                <AlertTriangle size={24} />
              </div>
              <h3 className="text-xl font-bold">Delete Stock Group</h3>
            </div>
            <p className="text-gray-600 text-xs mb-6">
              Are you sure you want to delete stock group &quot;{deletingGroup.name}&quot;?
            </p>
            <div className="flex space-x-3">
              <button
                onClick={() => setDeletingGroup(null)}
                disabled={saving}
                className="flex-1 px-4 py-2 border border-gray-200 rounded-lg font-semibold text-gray-600 hover:bg-gray-50 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(deletingGroup)}
                disabled={saving}
                className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-semibold text-xs flex items-center justify-center gap-1.5"
              >
                <Trash2 size={15} />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, Edit2, Trash2, HardDrive, X, ArrowLeft } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService } from '../services/dataService';
import { Godown } from '../types';
import { toast } from 'sonner';

export default function Godowns() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const initialMode = searchParams.get('mode');

  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(initialMode === 'create');
  const [editingGodown, setEditingGodown] = useState<Godown | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState<Partial<Godown>>({
    name: '',
    alias: '',
    parentGodown: 'Primary',
    address: '',
    allowStorage: true,
    ourStockWithThirdParty: false,
    thirdPartyStockWithUs: false
  });

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubscribe = dataService.onSnapshotCollection<Godown>('godowns', conditions, (fetched) => {
      setGodowns(fetched || []);
    });
    return () => unsubscribe();
  }, [activeCompany?.id]);

  useEffect(() => {
    if (isModalOpen) {
      setTimeout(() => nameInputRef.current?.focus(), 100);
    }
  }, [isModalOpen]);

  useEffect(() => {
    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen) return;
      ev.preventDefault();
      handleOpenCreate();
    };
    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen) {
        ev.preventDefault();
        void handleSave({ preventDefault: () => {} } as unknown as React.FormEvent);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isModalOpen) {
          setIsModalOpen(false);
        } else {
          navigate(-1);
        }
      }
    };
    window.addEventListener('tally-alt-c', onAltC);
    window.addEventListener('tally-ctrl-a', onCtrlA);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('tally-alt-c', onAltC);
      window.removeEventListener('tally-ctrl-a', onCtrlA);
      window.removeEventListener('keydown', onKeyDown);
    };
  });

  const handleOpenCreate = () => {
    setEditingGodown(null);
    setFormData({
      name: '',
      alias: '',
      parentGodown: 'Primary',
      address: '',
      allowStorage: true,
      ourStockWithThirdParty: false,
      thirdPartyStockWithUs: false
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (g: Godown) => {
    setEditingGodown(g);
    setFormData({ ...g });
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompany?.id) {
      toast.error('No active company selected');
      return;
    }
    if (!formData.name?.trim()) {
      toast.error('Godown name is required');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Omit<Godown, 'id'> = {
        name: formData.name.trim(),
        alias: formData.alias?.trim() || '',
        parentGodown: formData.parentGodown || 'Primary',
        address: formData.address?.trim() || '',
        allowStorage: formData.allowStorage !== false,
        ourStockWithThirdParty: !!formData.ourStockWithThirdParty,
        thirdPartyStockWithUs: !!formData.thirdPartyStockWithUs,
        companyId: activeCompany.id,
        createdBy: editingGodown?.createdBy || authService.getUser()?.uid || 'local-user',
        createdAt: editingGodown?.createdAt || new Date().toISOString()
      };

      if (editingGodown?.id) {
        await dataService.updateDocument('godowns', editingGodown.id, payload);
        toast.success(`Godown "${payload.name}" updated successfully`);
      } else {
        await dataService.addDocument('godowns', payload);
        toast.success(`Godown "${payload.name}" created successfully`);
      }

      setIsModalOpen(false);
      setEditingGodown(null);
    } catch (err: any) {
      console.error('Error saving godown:', err);
      toast.error('Failed to save godown: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (g: Godown) => {
    if (!g.id) return;
    if (g.name === 'Main Location' || g.name === 'Primary') {
      toast.error('Cannot delete default primary location');
      return;
    }
    if (!confirm(`Are you sure you want to delete godown "${g.name}"?`)) return;
    try {
      await dataService.deleteDocument('godowns', g.id);
      toast.success(`Godown "${g.name}" deleted`);
    } catch (err: any) {
      toast.error('Failed to delete godown: ' + err.message);
    }
  };

  const filteredGodowns = godowns.filter(g => 
    !searchTerm || 
    g.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
    (g.alias && g.alias.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  return (
    <div className="space-y-3">
      {/* Classic Header Bar */}
      <div className="bg-[#0c2038] text-white rounded-[3px] border border-slate-800 px-3.5 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 border border-white/20 text-white rounded-[3px] text-xs font-bold transition-colors cursor-pointer shrink-0"
            title="Back (Esc)"
          >
            <ArrowLeft size={13} />
            <span>Esc</span>
          </button>
          <div className="flex items-center gap-2">
            <h1 className="px-2 py-0.5 bg-[#0f766e] text-white rounded-[3px] text-xs font-bold uppercase tracking-wide flex items-center gap-1.5">
              <HardDrive size={13} />
              <span>Godowns / Locations</span>
            </h1>
            <p className="text-[11px] text-slate-300 hidden md:block">
              Multi-location warehouses, godowns, and storage facilities
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenCreate}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0f766e] hover:bg-[#0d625c] text-white rounded-[3px] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={14} />
          <span>Add New Godown</span>
        </button>
      </div>

      {/* Main Card */}
      <div className="bg-white rounded-[3px] border border-slate-300 overflow-hidden">
        {/* Search Toolbar */}
        <div className="px-3 py-2 border-b-2 border-[#0c2038] bg-[#f8fafc]">
          <div className="relative max-w-md">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              data-global-search="true"
              placeholder="Search godowns by name or alias (Ctrl+F)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#0f2942] text-amber-300 text-xs font-bold uppercase tracking-wider border-b border-slate-300">
              <tr>
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Alias</th>
                <th className="py-3 px-4">Parent Godown</th>
                <th className="py-3 px-4">Address</th>
                <th className="py-3 px-4 text-center">Allows Storage</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80">
              {filteredGodowns.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No godowns found. Click "Add New Godown" to create one.
                  </td>
                </tr>
              ) : (
                filteredGodowns.map((g) => (
                  <tr key={g.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-900">{g.name}</td>
                    <td className="py-3 px-4 text-slate-500 font-mono text-xs">{g.alias || '-'}</td>
                    <td className="py-3 px-4 text-slate-700 font-medium">{g.parentGodown}</td>
                    <td className="py-3 px-4 text-slate-600 truncate max-w-xs">{g.address || '-'}</td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                        g.allowStorage !== false 
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' 
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        {g.allowStorage !== false ? 'Yes' : 'No'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleOpenEdit(g)}
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                          title="Edit Godown"
                        >
                          <Edit2 size={15} />
                        </button>
                        <button
                          onClick={() => handleDelete(g)}
                          className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                          title="Delete Godown"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
          <span className="tabular-nums">{filteredGodowns.length} storage locations configured</span>
          <span>Classic Location Master</span>
        </div>
      </div>

      {/* Modal Dialog */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-3.5 flex items-center justify-between bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white">
              <h3 className="font-extrabold text-amber-300 text-sm uppercase tracking-wider">
                {editingGodown ? 'Edit Godown' : 'Create New Godown'}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer"
              >
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Name <span className="text-rose-500">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  type="text"
                  required
                  placeholder="e.g. Warehouse 1, Floor 2"
                  value={formData.name || ''}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Alias
                </label>
                <input
                  type="text"
                  placeholder="Short code / alternate name"
                  value={formData.alias || ''}
                  onChange={(e) => setFormData({ ...formData, alias: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Under (Parent Godown)
                </label>
                <select
                  value={formData.parentGodown || 'Primary'}
                  onChange={(e) => setFormData({ ...formData, parentGodown: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium bg-white"
                >
                  <option value="Primary">Primary</option>
                  {godowns
                    .filter(g => g.id !== editingGodown?.id)
                    .map(g => (
                      <option key={g.id} value={g.name}>
                        {g.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Address
                </label>
                <textarea
                  rows={2}
                  placeholder="Street address or location details"
                  value={formData.address || ''}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium"
                />
              </div>

              <div className="flex items-center justify-between py-2 border-t border-slate-100">
                <span className="text-sm font-semibold text-slate-700">Allow storage of materials?</span>
                <input
                  type="checkbox"
                  checked={formData.allowStorage !== false}
                  onChange={(e) => setFormData({ ...formData, allowStorage: e.target.checked })}
                  className="w-4 h-4 accent-[#0f2942] rounded"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 text-xs font-extrabold text-amber-300 bg-[#0f2942] hover:bg-[#163d66] rounded-lg shadow-xs transition-colors cursor-pointer"
                >
                  {isSubmitting ? 'Saving...' : editingGodown ? 'Update Godown' : 'Create Godown'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

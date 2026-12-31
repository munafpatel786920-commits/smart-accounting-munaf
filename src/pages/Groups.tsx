import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, Edit2, Trash2, Layers, X, ArrowLeft } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService } from '../services/dataService';
import { GroupMaster } from '../types';
import { TALLY_GROUPS, getGroupCategory } from '../constants';
import { toast } from 'sonner';

export default function Groups() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { activeCompany } = useCompany();
  const initialMode = searchParams.get('mode');

  const [groups, setGroups] = useState<GroupMaster[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(initialMode === 'create');
  const [editingGroup, setEditingGroup] = useState<GroupMaster | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState<Partial<GroupMaster>>({
    name: '',
    alias: '',
    parentGroup: 'Primary',
    natureOfGroup: 'Assets',
    isSubLedger: false,
    netDebitCreditBalReporting: false,
    usedForCalculation: false,
    allocationMethod: 'Not Applicable'
  });

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!activeCompany?.id) return;
    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];
    const unsubscribe = dataService.onSnapshotCollection<GroupMaster>('groups', conditions, (fetched) => {
      setGroups(fetched || []);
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
    setEditingGroup(null);
    setFormData({
      name: '',
      alias: '',
      parentGroup: 'Primary',
      natureOfGroup: 'Assets',
      isSubLedger: false,
      netDebitCreditBalReporting: false,
      usedForCalculation: false,
      allocationMethod: 'Not Applicable'
    });
    setIsModalOpen(true);
  };

  const handleOpenEdit = (g: GroupMaster) => {
    setEditingGroup(g);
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
      toast.error('Group name is required');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload: Omit<GroupMaster, 'id'> = {
        name: formData.name.trim(),
        alias: formData.alias?.trim() || '',
        parentGroup: formData.parentGroup || 'Primary',
        natureOfGroup: formData.natureOfGroup || 'Assets',
        isSubLedger: !!formData.isSubLedger,
        netDebitCreditBalReporting: !!formData.netDebitCreditBalReporting,
        usedForCalculation: !!formData.usedForCalculation,
        allocationMethod: formData.allocationMethod || 'Not Applicable',
        companyId: activeCompany.id,
        createdBy: editingGroup?.createdBy || authService.getUser()?.uid || 'local-user',
        createdAt: editingGroup?.createdAt || new Date().toISOString()
      };

      if (editingGroup?.id) {
        await dataService.updateDocument('groups', editingGroup.id, payload);
        toast.success(`Group "${payload.name}" updated successfully`);
      } else {
        await dataService.addDocument('groups', payload);
        toast.success(`Group "${payload.name}" created successfully`);
      }

      setIsModalOpen(false);
      setEditingGroup(null);
    } catch (err: any) {
      console.error('Error saving group:', err);
      toast.error('Failed to save group: ' + (err.message || 'Unknown error'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (g: GroupMaster) => {
    if (!g.id) return;
    if (TALLY_GROUPS.includes(g.name as any)) {
      toast.error('Cannot delete predefined system group');
      return;
    }
    if (!confirm(`Are you sure you want to delete group "${g.name}"?`)) return;
    try {
      await dataService.deleteDocument('groups', g.id);
      toast.success(`Group "${g.name}" deleted`);
    } catch (err: any) {
      toast.error('Failed to delete group: ' + err.message);
    }
  };

  // Predefined default standard groups + custom user groups
  const allDisplayGroups = [
    ...groups,
    ...TALLY_GROUPS.filter(tg => !groups.some(g => g.name === tg)).map(tg => ({
      id: `default_${tg}`,
      name: tg,
      alias: '',
      parentGroup: 'Primary',
      natureOfGroup: getGroupCategory(tg) as any,
      companyId: activeCompany?.id || '',
      createdBy: 'system',
      createdAt: '',
      isSystem: true
    }))
  ];

  const filteredGroups = allDisplayGroups.filter(g => 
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
              <Layers size={13} />
              <span>Account Groups</span>
            </h1>
            <p className="text-[11px] text-slate-300 hidden md:block">
              Hierarchical chart of accounts and parent balance sheet groupings
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenCreate}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0f766e] hover:bg-[#0d625c] text-white rounded-[3px] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={14} />
          <span>Add Custom Group</span>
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
              placeholder="Search groups by name or alias (Ctrl+F)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-[3px] focus:outline-none focus:border-[#0c2038]"
            />
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#0f2942] text-amber-300 text-xs font-bold uppercase tracking-wider border-b border-slate-300">
              <tr>
                <th className="py-3 px-4">Group Name</th>
                <th className="py-3 px-4">Alias</th>
                <th className="py-3 px-4">Parent Group</th>
                <th className="py-3 px-4">Nature / Category</th>
                <th className="py-3 px-4 text-center">Type</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80">
              {filteredGroups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400">
                    No groups found.
                  </td>
                </tr>
              ) : (
                filteredGroups.map((g: any) => (
                  <tr key={g.id || g.name} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                    <td className="py-3 px-4 font-bold text-slate-900">{g.name}</td>
                    <td className="py-3 px-4 text-slate-500 font-mono text-xs">{g.alias || '-'}</td>
                    <td className="py-3 px-4 text-slate-700 font-medium">{g.parentGroup || 'Primary'}</td>
                    <td className="py-3 px-4">
                      <span className="px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200">
                        {g.natureOfGroup || getGroupCategory(g.name)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                        g.isSystem 
                          ? 'bg-blue-50 text-blue-700 border border-blue-200' 
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}>
                        {g.isSystem ? 'Standard' : 'Custom'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {!g.isSystem ? (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleOpenEdit(g)}
                            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                            title="Edit Group"
                          >
                            <Edit2 size={15} />
                          </button>
                          <button
                            onClick={() => handleDelete(g)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                            title="Delete Group"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Standard</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
          <span className="tabular-nums">Showing {filteredGroups.length} of {allDisplayGroups.length} account groups</span>
          <span>Classic Chart of Accounts</span>
        </div>
      </div>

      {/* Modal Dialog */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 py-3.5 flex items-center justify-between bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white">
              <h3 className="font-extrabold text-amber-300 text-sm uppercase tracking-wider">
                {editingGroup ? 'Edit Group' : 'Create Custom Group'}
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
                  Group Name <span className="text-rose-500">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  type="text"
                  required
                  placeholder="e.g. Administrative Expenses, North Zone Debtors"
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
                  Under (Parent Group)
                </label>
                <select
                  value={formData.parentGroup || 'Primary'}
                  onChange={(e) => {
                    const parent = e.target.value;
                    const cat = getGroupCategory(parent);
                    setFormData({ 
                      ...formData, 
                      parentGroup: parent,
                      natureOfGroup: (cat === 'Assets' || cat === 'Liabilities' || cat === 'Income' || cat === 'Expenses') ? cat : 'Assets'
                    });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium bg-white"
                >
                  <option value="Primary">Primary</option>
                  {TALLY_GROUPS.map(g => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Nature of Group
                </label>
                <select
                  value={formData.natureOfGroup || 'Assets'}
                  onChange={(e) => setFormData({ ...formData, natureOfGroup: e.target.value as any })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#0f2942] font-medium bg-white"
                >
                  <option value="Assets">Assets</option>
                  <option value="Liabilities">Liabilities</option>
                  <option value="Income">Income</option>
                  <option value="Expenses">Expenses</option>
                </select>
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
                  {isSubmitting ? 'Saving...' : editingGroup ? 'Update Group' : 'Create Group'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

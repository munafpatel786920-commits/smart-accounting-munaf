import React, { useState, useEffect, useRef } from 'react';
import { collection, addDoc, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { CostCenter, CostCategory } from '../types';
import { Plus, Edit2, Trash2, X, Search, FileDown, PieChart, ArrowLeft, AlertTriangle, FolderTree } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import * as XLSX from 'xlsx';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';

export default function CostCenters() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeCompany } = useCompany();

  const initialTab = searchParams.get('tab') === 'categories' ? 'categories' : 'centres';
  const [activeTab, setActiveTab] = useState<'centres' | 'categories'>(initialTab);

  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [costCategories, setCostCategories] = useState<CostCategory[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ name: '', categoryId: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<{ type: 'centre' | 'category'; id: string; name: string } | null>(null);

  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryFormData, setCategoryFormData] = useState({ name: '' });

  const firstInputRef = useRef<HTMLInputElement>(null);
  const categoryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'categories') setActiveTab('categories');
    else if (tabParam === 'centres') setActiveTab('centres');

    const action = searchParams.get('action') || searchParams.get('mode');
    if (action === 'create') {
      if (tabParam === 'categories') {
        setEditingCategoryId(null);
        setCategoryFormData({ name: '' });
        setIsCategoryModalOpen(true);
      } else {
        setEditingId(null);
        setFormData({ name: '', categoryId: '' });
        setIsModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      next.delete('mode');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribe = dataService.onSnapshotCollection<CostCenter>(
      'costCenters',
      conditions,
      (fetchedData) => {
        setCostCenters(fetchedData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    const unsubscribeCategories = dataService.onSnapshotCollection<CostCategory>(
      'costCategories',
      conditions,
      (fetchedData) => {
        setCostCategories(fetchedData);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
      }
    );

    return () => {
      unsubscribe();
      unsubscribeCategories();
    };
  }, [activeCompany?.id]);

  useEffect(() => {
    if (isModalOpen && firstInputRef.current) {
      setTimeout(() => firstInputRef.current?.focus(), 50);
    }
  }, [isModalOpen]);

  useEffect(() => {
    if (isCategoryModalOpen && categoryInputRef.current) {
      setTimeout(() => categoryInputRef.current?.focus(), 50);
    }
  }, [isCategoryModalOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!uid || !activeCompany) return;

    const trimmedName = formData.name.trim();
    if (!trimmedName) {
      toast.error('Cost Centre name is required');
      return;
    }

    const dup = costCenters.some(
      cc => cc.id !== editingId && cc.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      toast.error(`Cost Centre "${trimmedName}" already exists`);
      return;
    }

    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (editingId) {
        const updatePayload = {
          name: trimmedName,
          categoryId: formData.categoryId
        };
        if (useLocalStore) {
          await dataService.updateDocument('costCenters', editingId, updatePayload);
        } else {
          await updateDoc(doc(db, 'costCenters', editingId), updatePayload);
        }
      } else {
        const newPayload = {
          name: trimmedName,
          categoryId: formData.categoryId,
          companyId: activeCompany.id,
          createdBy: uid,
          createdAt: new Date().toISOString()
        };
        if (useLocalStore) {
          await dataService.addDocument('costCenters', newPayload);
        } else {
          await addDoc(collection(db, 'costCenters'), newPayload);
        }
      }
      setIsModalOpen(false);
      setEditingId(null);
      setFormData({ name: '', categoryId: '' });
      toast.success(editingId ? 'Cost Centre updated' : 'Cost Centre created');
    } catch (error: any) {
      console.error('Error saving cost centre:', error);
      toast.error('Failed to save cost centre: ' + error.message);
    }
  };

  const handleCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!uid || !activeCompany) return;

    const trimmedName = categoryFormData.name.trim();
    if (!trimmedName) {
      toast.error('Cost Category name is required');
      return;
    }

    const dup = costCategories.some(
      c => c.id !== editingCategoryId && c.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      toast.error(`Cost Category "${trimmedName}" already exists`);
      return;
    }

    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (editingCategoryId) {
        const updatePayload = { name: trimmedName };
        if (useLocalStore) {
          await dataService.updateDocument('costCategories', editingCategoryId, updatePayload);
        } else {
          await updateDoc(doc(db, 'costCategories', editingCategoryId), updatePayload);
        }
        toast.success('Cost Category updated');
      } else {
        const catPayload = {
          name: trimmedName,
          companyId: activeCompany.id,
          createdBy: uid,
          createdAt: new Date().toISOString()
        };
        const docRef = useLocalStore
          ? await dataService.addDocument('costCategories', catPayload)
          : await addDoc(collection(db, 'costCategories'), catPayload);
        setFormData(prev => ({ ...prev, categoryId: docRef.id }));
        toast.success('Cost Category created');
      }
      setIsCategoryModalOpen(false);
      setEditingCategoryId(null);
      setCategoryFormData({ name: '' });
    } catch (error: any) {
      console.error('Error saving cost category:', error);
      toast.error('Failed to save cost category: ' + error.message);
    }
  };

  const handleDelete = async () => {
    if (!itemToDelete) return;
    try {
      const collectionName = itemToDelete.type === 'category' ? 'costCategories' : 'costCenters';
      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument(collectionName, itemToDelete.id);
      } else {
        await deleteDoc(doc(db, collectionName, itemToDelete.id));
      }
      toast.success(`${itemToDelete.type === 'category' ? 'Cost Category' : 'Cost Centre'} deleted`);
      setIsDeleteOpen(false);
      setItemToDelete(null);
    } catch (error) {
      toast.error('Failed to delete record');
    }
  };

  useEffect(() => {
    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      ev.preventDefault();
      if (activeTab === 'categories') {
        setEditingCategoryId(null);
        setCategoryFormData({ name: '' });
        setIsCategoryModalOpen(true);
      } else {
        setEditingId(null);
        setFormData({ name: '', categoryId: '' });
        setIsModalOpen(true);
      }
    };
    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      const syntheticEvent = { preventDefault: () => {} } as unknown as React.FormEvent;
      if (isModalOpen) {
        ev.preventDefault();
        void handleSubmit(syntheticEvent);
      } else if (isCategoryModalOpen) {
        ev.preventDefault();
        void handleCategorySubmit(syntheticEvent);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isDeleteOpen) {
          setIsDeleteOpen(false);
        } else if (isCategoryModalOpen) {
          setIsCategoryModalOpen(false);
        } else if (isModalOpen) {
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

  const exportToExcel = () => {
    const wb = XLSX.utils.book_new();
    const centresSheet = XLSX.utils.json_to_sheet(
      costCenters.map((cc, i) => ({
        '#': i + 1,
        'Cost Centre Name': cc.name,
        Category: costCategories.find(c => c.id === cc.categoryId)?.name || 'Primary Cost Category',
      }))
    );
    const categoriesSheet = XLSX.utils.json_to_sheet(
      costCategories.map((c, i) => ({
        '#': i + 1,
        'Category Name': c.name,
        'Linked Centres': costCenters.filter(cc => cc.categoryId === c.id).length,
      }))
    );
    XLSX.utils.book_append_sheet(wb, centresSheet, 'Cost Centres');
    XLSX.utils.book_append_sheet(wb, categoriesSheet, 'Cost Categories');
    XLSX.writeFile(wb, 'Cost_Centres_And_Categories.xlsx');
  };

  const filteredCostCenters = costCenters.filter(cc => {
    const catName = costCategories.find(c => c.id === cc.categoryId)?.name || 'Primary Cost Category';
    return (
      cc.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      catName.toLowerCase().includes(searchTerm.toLowerCase())
    );
  });

  const filteredCategories = costCategories.filter(cat =>
    cat.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-3 font-sans">
      {/* Classic Header Bar */}
      <div className="bg-[#0c2038] text-white px-3.5 py-2 rounded-[3px] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-1 px-2.5 py-1 bg-white/10 hover:bg-white/20 text-white rounded-[3px] border border-white/20 text-xs font-bold transition-colors cursor-pointer shrink-0"
            title="Back (Esc)"
          >
            <ArrowLeft size={13} />
            <span>Esc</span>
          </button>
          <div className="flex items-center gap-2">
            <h1 className="px-2 py-0.5 bg-[#0f766e] text-white rounded-[3px] text-xs font-bold uppercase tracking-wide flex items-center gap-1.5">
              {activeTab === 'categories' ? <FolderTree size={13} /> : <PieChart size={13} />}
              <span>Cost Centres &amp; Categories</span>
            </h1>
            <p className="text-[11px] text-slate-300 hidden md:block">
              Departments, branches, projects, and cost allocation categories
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
            <input
              type="text"
              data-global-search="true"
              placeholder="Search (Ctrl+F)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-7 pr-2.5 py-1 bg-white border border-slate-300 rounded-[3px] text-xs text-slate-800 font-medium outline-none min-w-[180px]"
            />
          </div>
          <button
            onClick={exportToExcel}
            className="p-1 px-2 bg-white/10 hover:bg-white/20 text-white rounded-[3px] border border-white/20 transition-colors cursor-pointer"
            title={t('export_excel')}
          >
            <FileDown size={15} />
          </button>
          <button
            onClick={() => {
              setEditingCategoryId(null);
              setCategoryFormData({ name: '' });
              setIsCategoryModalOpen(true);
            }}
            className="bg-white/15 hover:bg-white/25 border border-white/20 text-white px-3 py-1.5 rounded-lg text-xs font-bold tracking-wider transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} /> Category
          </button>
          <button
            onClick={() => {
              setEditingId(null);
              setFormData({ name: '', categoryId: '' });
              setIsModalOpen(true);
            }}
            className="bg-amber-400 hover:bg-amber-300 text-slate-950 px-3.5 py-1.5 rounded-lg text-xs font-extrabold tracking-wider transition-all flex items-center gap-1.5 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} /> Cost Centre
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-300 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('centres')}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
            activeTab === 'centres'
              ? 'bg-[#0f2942] text-amber-300 shadow-xs'
              : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
          }`}
        >
          Cost Centres ({costCenters.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('categories')}
          className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
            activeTab === 'categories'
              ? 'bg-[#0f2942] text-amber-300 shadow-xs'
              : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
          }`}
        >
          Cost Categories ({costCategories.length})
        </button>
      </div>

      {activeTab === 'centres' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                <th className="p-3 w-14 text-center">#</th>
                <th className="p-3">Cost Centre Name</th>
                <th className="p-3">Cost Category</th>
                <th className="p-3 w-32 text-center">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCostCenters.map((cc, index) => (
                <tr key={cc.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                  <td className="p-3 text-xs font-semibold text-slate-500 text-center tabular-nums">
                    {index + 1}
                  </td>
                  <td className="p-3 text-sm font-bold text-[#0f2942]">{cc.name}</td>
                  <td className="p-3 text-xs font-semibold">
                    <span className="inline-block bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-md">
                      {costCategories.find(c => c.id === cc.categoryId)?.name || 'Primary Cost Category'}
                    </span>
                  </td>
                  <td className="p-3 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        onClick={() => {
                          setEditingId(cc.id || null);
                          setFormData({ name: cc.name, categoryId: cc.categoryId || '' });
                          setIsModalOpen(true);
                        }}
                        className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                        title="Alter Cost Centre"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={() => {
                          if (!cc.id) return;
                          setItemToDelete({ type: 'centre', id: cc.id, name: cc.name });
                          setIsDeleteOpen(true);
                        }}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                        title="Delete Cost Centre"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredCostCenters.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-8 text-center text-slate-500 text-sm font-medium">
                    {searchTerm ? 'No cost centres found matching your search.' : 'No cost centres created yet. Press Alt+C to create one.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
            <span className="tabular-nums">{filteredCostCenters.length} cost centres · {costCategories.length} categories</span>
            <span>Alt+C Create · Esc Back</span>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
                <th className="p-3 w-14 text-center">#</th>
                <th className="p-3">Cost Category Name</th>
                <th className="p-3">Linked Cost Centres</th>
                <th className="p-3 w-32 text-center">{t('actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr className="bg-slate-50/80">
                <td className="p-3 text-xs font-semibold text-slate-400 text-center">—</td>
                <td className="p-3 text-sm font-bold text-[#0f2942]">
                  Primary Cost Category
                  <span className="ml-2 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    System Default
                  </span>
                </td>
                <td className="p-3 text-xs text-slate-600 font-medium tabular-nums">
                  {costCenters.filter(cc => !cc.categoryId).length} centre(s)
                </td>
                <td className="p-3 text-center text-[11px] text-slate-400">Default</td>
              </tr>
              {filteredCategories.map((cat, index) => {
                const linkedCount = costCenters.filter(cc => cc.categoryId === cat.id).length;
                return (
                  <tr key={cat.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors">
                    <td className="p-3 text-xs font-semibold text-slate-500 text-center tabular-nums">
                      {index + 1}
                    </td>
                    <td className="p-3 text-sm font-bold text-[#0f2942]">{cat.name}</td>
                    <td className="p-3 text-xs text-slate-600 font-semibold tabular-nums">
                      {linkedCount} centre(s)
                    </td>
                    <td className="p-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => {
                            setEditingCategoryId(cat.id || null);
                            setCategoryFormData({ name: cat.name });
                            setIsCategoryModalOpen(true);
                          }}
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                          title="Alter Cost Category"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          onClick={() => {
                            if (!cat.id) return;
                            setItemToDelete({ type: 'category', id: cat.id, name: cat.name });
                            setIsDeleteOpen(true);
                          }}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                          title="Delete Cost Category"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filteredCategories.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-slate-500 text-xs font-medium">
                    No custom cost categories created yet. Press Alt+C to add categories like Departments, Branches, or Sales Team.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
            <span className="tabular-nums">{filteredCategories.length + 1} total categories</span>
            <span>Alt+C Create Category · Esc Back</span>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-2xl overflow-hidden relative">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-5 py-3.5 flex justify-between items-center">
              <h2 className="text-xs font-extrabold text-amber-300 uppercase tracking-widest">
                {editingId ? 'Alter Cost Centre' : 'Create Cost Centre'}
              </h2>
              <button onClick={() => setIsModalOpen(false)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-[11px] font-bold cursor-pointer">
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-5">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">Category</label>
                  <select
                    value={formData.categoryId}
                    onChange={(e) => setFormData({ ...formData, categoryId: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 text-slate-800 rounded-lg text-sm font-semibold outline-none focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="">Primary Cost Category</option>
                    {costCategories.map(c => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">{t('name')} <span className="text-rose-500">*</span></label>
                  <input
                    ref={firstInputRef}
                    required
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 text-slate-800 rounded-lg text-sm font-semibold outline-none focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-2">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-xs font-bold uppercase rounded-lg border border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer">
                  {t('cancel')}
                </button>
                <button type="submit" className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-colors shadow-sm cursor-pointer">
                  {t('save')} (Ctrl+A)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isCategoryModalOpen && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-2xl overflow-hidden relative">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-5 py-3.5 flex justify-between items-center">
              <h2 className="text-xs font-extrabold text-amber-300 uppercase tracking-widest">
                {editingCategoryId ? 'Alter Cost Category' : 'Create Cost Category'}
              </h2>
              <button onClick={() => setIsCategoryModalOpen(false)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-[11px] font-bold cursor-pointer">
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleCategorySubmit} className="p-5">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">Category Name <span className="text-rose-500">*</span></label>
                  <input
                    ref={categoryInputRef}
                    required
                    type="text"
                    placeholder="e.g. Departments, Branches, Projects"
                    value={categoryFormData.name}
                    onChange={(e) => setCategoryFormData({ name: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 text-slate-800 rounded-lg text-sm font-semibold outline-none focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-2">
                <button type="button" onClick={() => setIsCategoryModalOpen(false)} className="px-4 py-2 text-xs font-bold uppercase rounded-lg border border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer">
                  {t('cancel')}
                </button>
                <button type="submit" className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-extrabold uppercase tracking-wider transition-colors shadow-sm cursor-pointer">
                  {t('save')} (Ctrl+A)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isDeleteOpen && itemToDelete && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-300" />
                <span>Delete {itemToDelete.type === 'category' ? 'Cost Category' : 'Cost Centre'}?</span>
              </h3>
              <button onClick={() => setIsDeleteOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5">
              <p className="text-sm text-slate-600 font-medium">
                Are you sure you want to delete <span className="font-bold text-slate-900">&quot;{itemToDelete.name}&quot;</span>? This action cannot be undone.
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <button onClick={() => setIsDeleteOpen(false)} className="px-4 py-2 text-xs font-bold uppercase rounded-lg border border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer">
                  {t('cancel')}
                </button>
                <button onClick={handleDelete} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-extrabold uppercase transition-colors shadow-sm cursor-pointer">
                  {t('delete')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

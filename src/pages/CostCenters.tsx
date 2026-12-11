import React, { useState, useEffect, useRef } from 'react';
import { collection, addDoc, doc, updateDoc, deleteDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { CostCenter, CostCategory } from '../types';
import { Plus, Edit2, Trash2, X, Search, FileDown, PieChart, ArrowLeft, AlertTriangle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import * as XLSX from 'xlsx';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';

export default function CostCenters() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { activeCompany } = useCompany();
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [costCategories, setCostCategories] = useState<CostCategory[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({ name: '', categoryId: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);

  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [categoryFormData, setCategoryFormData] = useState({ name: '' });

  const firstInputRef = useRef<HTMLInputElement>(null);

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
      setTimeout(() => {
        firstInputRef.current?.focus();
      }, 50);
    }
  }, [isModalOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid || authService.getUser()?.uid;
    if (!uid || !activeCompany) return;

    try {
      const useLocalStore = isDemoMode() || isElectronEnvironment();
      if (editingId) {
        const updatePayload = {
          name: formData.name,
          categoryId: formData.categoryId
        };
        if (useLocalStore) {
          await dataService.updateDocument('costCenters', editingId, updatePayload);
        } else {
          await updateDoc(doc(db, 'costCenters', editingId), updatePayload);
        }
      } else {
        const newPayload = {
          ...formData,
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

    try {
      const catPayload = {
        ...categoryFormData,
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const docRef = (isDemoMode() || isElectronEnvironment())
        ? await dataService.addDocument('costCategories', catPayload)
        : await addDoc(collection(db, 'costCategories'), catPayload);
      setFormData(prev => ({ ...prev, categoryId: docRef.id }));
      setIsCategoryModalOpen(false);
      setCategoryFormData({ name: '' });
      toast.success('Cost Category created');
    } catch (error: any) {
      console.error('Error creating cost category:', error);
      toast.error('Failed to create cost category: ' + error.message);
    }
  };

  const handleDelete = async () => {
    if (!itemToDelete) return;
    try {
      if (isDemoMode() || isElectronEnvironment()) {
        await dataService.deleteDocument('costCenters', itemToDelete);
      } else {
        await deleteDoc(doc(db, 'costCenters', itemToDelete));
      }
      toast.success('Cost Centre deleted');
      setIsDeleteOpen(false);
      setItemToDelete(null);
    } catch (error) {
      toast.error('Failed to delete cost centre');
    }
  };

  const exportToExcel = () => {
    const data = costCenters.map(cc => ({ 'Cost Centre Name': cc.name }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Cost Centres");
    XLSX.writeFile(wb, "Cost_Centres.xlsx");
  };

  const filteredCostCenters = costCenters.filter(cc =>
    cc.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="space-y-5 font-sans">
      {/* Executive Header Banner */}
      <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white p-5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="p-2.5 bg-white/10 border border-white/20 rounded-xl text-amber-300">
            <PieChart size={22} />
          </div>
          <div>
            <h1 className="text-lg font-extrabold uppercase tracking-tight text-white">Cost Centres</h1>
            <p className="text-xs font-medium text-sky-200 mt-0.5">{t('manage')} Cost Centres &amp; Department Categories</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
            <input
              type="text"
              placeholder={t('search')}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-xs text-slate-800 font-medium outline-none focus:ring-2 focus:ring-blue-400 min-w-[200px]"
            />
          </div>
          <button 
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-1 px-3 py-2 bg-white/15 hover:bg-white/25 text-white rounded-lg border border-white/20 text-xs font-bold transition-colors cursor-pointer"
            title="Back (Esc)"
          >
            <ArrowLeft size={14} />
            <span>Esc</span>
          </button>
          <button 
            onClick={exportToExcel}
            className="p-2 bg-white/15 hover:bg-white/25 text-white rounded-lg border border-white/20 transition-colors cursor-pointer"
            title={t('export_excel')}
          >
            <FileDown size={17} />
          </button>
          <button 
            onClick={() => {
              setCategoryFormData({ name: '' });
              setIsCategoryModalOpen(true);
            }}
            className="bg-white/15 hover:bg-white/25 border border-white/20 text-white px-3.5 py-2 rounded-lg text-xs font-bold tracking-wider transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} /> Category
          </button>
          <button 
            onClick={() => {
              setEditingId(null);
              setFormData({ name: '', categoryId: '' });
              setIsModalOpen(true);
            }}
            className="bg-amber-400 hover:bg-amber-300 text-slate-950 px-4 py-2 rounded-lg text-xs font-extrabold tracking-wider transition-all flex items-center gap-1.5 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus size={14} /> Center
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#0f2942] text-amber-300 text-[11px] uppercase tracking-wider font-bold">
              <th className="p-3.5 w-16 text-center">#</th>
              <th className="p-3.5">{t('name')}</th>
              <th className="p-3.5">Category</th>
              <th className="p-3.5 w-32 text-center">{t('actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredCostCenters.map((cc, index) => (
              <tr key={cc.id} className="even:bg-slate-50/70 hover:bg-blue-50/60 transition-colors group">
                <td className="p-3.5 text-xs font-semibold text-slate-500 text-center tabular-nums">
                  {index + 1}
                </td>
                <td className="p-3.5 text-sm font-bold text-[#0f2942]">
                  {cc.name}
                </td>
                <td className="p-3.5 text-xs font-semibold">
                  <span className="inline-block bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 rounded-md">
                    {costCategories.find(c => c.id === cc.categoryId)?.name || 'Primary Cost Category'}
                  </span>
                </td>
                <td className="p-3.5 text-right">
                  <div className="flex items-center justify-center gap-1">
                    <button
                      onClick={() => {
                        setEditingId(cc.id || null);
                        setFormData({ name: cc.name, categoryId: cc.categoryId || '' });
                        setIsModalOpen(true);
                      }}
                      className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                      title={t('edit')}
                    >
                      <Edit2 size={14} />
                    </button>
                    <button
                      onClick={() => {
                        setItemToDelete(cc.id || null);
                        setIsDeleteOpen(true);
                      }}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                      title={t('delete')}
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
                  {searchTerm ? 'No cost centres found matching your search.' : 'No cost centres created yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex items-center justify-between font-medium">
          <span className="tabular-nums">{filteredCostCenters.length} cost centres · {costCategories.length} categories</span>
          <span>Classic Cost Allocation</span>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-2xl overflow-hidden relative">
            <div className="bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white px-5 py-3.5 flex justify-between items-center">
              <h2 className="text-xs font-extrabold text-amber-300 uppercase tracking-widest">
                {editingId ? 'Edit Cost Centre' : 'Create Cost Centre'}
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
                  {t('save')}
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
                Create Cost Category
              </h2>
              <button onClick={() => setIsCategoryModalOpen(false)} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-[11px] font-bold cursor-pointer">
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            
            <form onSubmit={handleCategorySubmit} className="p-5">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700">{t('name')} <span className="text-rose-500">*</span></label>
                  <input
                    required
                    autoFocus
                    type="text"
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
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isDeleteOpen && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-300" />
                <span>Delete Cost Centre?</span>
              </h3>
              <button onClick={() => setIsDeleteOpen(false)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="p-5">
              <p className="text-sm text-slate-600 font-medium">Are you sure you want to delete this cost centre? This action cannot be undone.</p>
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

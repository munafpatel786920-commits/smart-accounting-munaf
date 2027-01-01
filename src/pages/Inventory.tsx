import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { collection, addDoc, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { Product, Voucher, Godown, UnitMaster, BarcodeType } from '../types';
import { formatCurrency } from '../lib/utils';
import { calculateProductStocks } from '../lib/voucherUtils';
import { Plus, Search, Edit2, Trash2, X, Package, Upload, AlertTriangle, FileText, Download, Eye, Check, ArrowLeft, Layers, ChevronRight, Sparkles, Barcode, ScanLine, RefreshCw, Printer } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { useCompany } from '../contexts/CompanyContext';
import { dataService, authService, isDemoMode, isElectronEnvironment } from '../services/dataService';
import ProductSummaryModal from '../components/ProductSummaryModal';
import InventoryScannerModal from '../components/InventoryScannerModal';
import BarcodeLabelModal from '../components/BarcodeLabelModal';
import CameraBarcodeScannerModal from '../components/CameraBarcodeScannerModal';
import {
  BARCODE_TYPES,
  findDuplicateSkuOrBarcode,
  findProductByScan,
  generateUniqueBarcode,
  generateUniqueSku,
  getAllProductBarcodes,
  getProductBarcode,
  matchesProductSearch,
} from '../lib/barcodeUtils';

const DEFAULT_UNIT_OPTIONS = [
  { symbol: 'Pcs', formalName: 'Pieces', decimalPlaces: 0 },
  { symbol: 'Kg', formalName: 'Kilograms', decimalPlaces: 2 },
  { symbol: 'Ltr', formalName: 'Litres', decimalPlaces: 2 },
  { symbol: 'Mtr', formalName: 'Metres', decimalPlaces: 0 },
  { symbol: 'Box', formalName: 'Box', decimalPlaces: 0 },
  { symbol: 'Nos', formalName: 'Numbers', decimalPlaces: 0 },
];

export default function Inventory() {
  const { t } = useTranslation();
  const { activeCompany } = useCompany();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [products, setProducts] = useState<Product[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [godowns, setGodowns] = useState<Godown[]>([]);
  const [units, setUnits] = useState<UnitMaster[]>([]);
  const [stockGroups, setStockGroups] = useState<any[]>([]);
  const [isCreatingUnitInline, setIsCreatingUnitInline] = useState(false);
  const [newUnitData, setNewUnitData] = useState({ symbol: '', formalName: '', decimalPlaces: 0 });
  const [savingNewUnit, setSavingNewUnit] = useState(false);
  const newUnitSymbolRef = useRef<HTMLInputElement>(null);

  const [isCreatingStockGroupInline, setIsCreatingStockGroupInline] = useState(false);
  const [newStockGroupName, setNewStockGroupName] = useState('');
  const [savingNewStockGroup, setSavingNewStockGroup] = useState(false);
  const newStockGroupRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedStockGroup, setSelectedStockGroup] = useState<string>('ALL');
  const [selectedSummaryProduct, setSelectedSummaryProduct] = useState<Product | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isScannerModalOpen, setIsScannerModalOpen] = useState(false);
  const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);
  const [isBarcodeLookupOpen, setIsBarcodeLookupOpen] = useState(false);
  const [barcodeModalProductId, setBarcodeModalProductId] = useState<string | null>(null);
  const [isFormBarcodeScannerOpen, setIsFormBarcodeScannerOpen] = useState(false);
  const [barcodeScanTarget, setBarcodeScanTarget] = useState<'primary' | 'additional'>('primary');
  const [additionalBarcodeInput, setAdditionalBarcodeInput] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const firstInputRef = useRef<HTMLInputElement>(null);
  const mainContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mainContainerRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
      const isInsideModal = target.closest('.modal-content');
      
      if (!isInput && !isInsideModal && !isModalOpen && !isScannerModalOpen) {
        mainContainerRef.current?.focus();
      }
    };

    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, [isModalOpen, isScannerModalOpen]);

  useEffect(() => {
    if (isModalOpen) {
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      setTimeout(() => firstInputRef.current?.focus(), 100);
    }
  }, [isModalOpen]);

  const resolveProductStockGroup = React.useCallback((product: Product): string => {
    const raw = (product.stockGroup || '').trim();
    if (!raw) return 'Primary';
    const matched = stockGroups.find(
      (sg: any) => sg.id === raw || (sg.name || '').trim().toLowerCase() === raw.toLowerCase()
    );
    return matched?.name?.trim() || raw;
  }, [stockGroups]);

  const availableStockGroupNames = React.useMemo(() => {
    const groupSet = new Set<string>(['Primary']);
    stockGroups.forEach((sg: any) => {
      if (sg?.name?.trim()) groupSet.add(sg.name.trim());
    });
    products.forEach((p) => {
      groupSet.add(resolveProductStockGroup(p));
    });
    return Array.from(groupSet).sort((a, b) => {
      if (a === 'Primary') return -1;
      if (b === 'Primary') return 1;
      return a.localeCompare(b);
    });
  }, [stockGroups, products, resolveProductStockGroup]);

  const displayStockGroupNames = React.useMemo(() => {
    return availableStockGroupNames.filter(groupName =>
      products.some(p => resolveProductStockGroup(p) === groupName)
    );
  }, [availableStockGroupNames, products, resolveProductStockGroup]);

  useEffect(() => {
    if (selectedStockGroup !== 'ALL' && !displayStockGroupNames.includes(selectedStockGroup)) {
      setSelectedStockGroup('ALL');
      setSelectedIndex(0);
    }
  }, [selectedStockGroup, displayStockGroupNames]);

  const isGroupListView = selectedStockGroup === 'ALL' && searchTerm.trim() === '';

  const filteredProducts = products.filter(p => {
    const groupName = resolveProductStockGroup(p);
    const matchesGroup = selectedStockGroup === 'ALL' || groupName === selectedStockGroup;
    if (!matchesGroup) return false;
    if (!searchTerm.trim()) return true;
    return matchesProductSearch(p, searchTerm, [groupName]);
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[data-global-modal="true"]')) return;

      if (isModalOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (isCreatingUnitInline) {
            setIsCreatingUnitInline(false);
            return;
          }
          setIsModalOpen(false);
          return;
        }

        // Form field navigation: Enter and Arrow Up/Down
        if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const activeElement = document.activeElement;
          if (activeElement?.closest('[data-inline-unit-panel]') || activeElement?.closest('[data-inline-barcode-panel]')) {
            return;
          }
          if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'SELECT' || activeElement.tagName === 'TEXTAREA' || activeElement.tagName === 'BUTTON')) {
            const form = activeElement.closest('form');
            if (form) {
              const inputs = Array.from(form.querySelectorAll('input:not([type="hidden"]), select, textarea, button[type="submit"]')) as HTMLElement[];
              const currentIndex = inputs.indexOf(activeElement as HTMLElement);

              if (e.key === 'Enter' || e.key === 'ArrowDown') {
                // Don't prevent default for Enter on submit button
                if (e.key === 'Enter' && activeElement.tagName === 'BUTTON' && (activeElement as HTMLButtonElement).type === 'submit') {
                  return;
                }
                
                e.preventDefault();
                const nextIndex = (currentIndex + 1) % inputs.length;
                inputs[nextIndex]?.focus();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prevIndex = (currentIndex - 1 + inputs.length) % inputs.length;
                inputs[prevIndex]?.focus();
              }
            }
          }
        }
        return;
      }

      if (selectedSummaryProduct) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setSelectedSummaryProduct(null);
        }
        return;
      }

      if (deletingProduct) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setDeletingProduct(null);
        }
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Escape') {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
        return;
      }

      const activeListCount = isGroupListView ? displayStockGroupNames.length : filteredProducts.length;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => Math.min(prev + 1, Math.max(0, activeListCount - 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(prev => Math.max(prev - 1, 0));
      } else if (e.key === 'Enter') {
        if (isGroupListView) {
          if (displayStockGroupNames[selectedIndex]) {
            e.preventDefault();
            setSelectedStockGroup(displayStockGroupNames[selectedIndex]);
            setSelectedIndex(0);
          }
        } else if (filteredProducts[selectedIndex]) {
          handleEdit(filteredProducts[selectedIndex]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (selectedStockGroup !== 'ALL') {
          setSelectedStockGroup('ALL');
          setSelectedIndex(0);
          return;
        }
        if (window.history.length > 1) {
          navigate(-1);
        } else {
          navigate('/');
        }
      } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.altKey) {
        setEditingId(null);
        setAdditionalBarcodeInput('');
        setFormData({
          name: '',
          sku: generateUniqueSku(products),
          stockGroup: selectedStockGroup !== 'ALL' ? selectedStockGroup : 'Primary',
          hsnCode: '',
          barcode: '',
          barcodeType: 'Code 128',
          additionalBarcodes: [],
          unit: 'Pcs',
          openingStock: 0,
          stockQuantity: 0,
          purchasePrice: 0,
          salesPrice: 0,
          gstRate: 18
        });
        setIsModalOpen(true);
      }
    };

    const onAltC = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen || deletingProduct || selectedSummaryProduct || isScannerModalOpen || isImportModalOpen) return;
      ev.preventDefault();
      setEditingId(null);
      setAdditionalBarcodeInput('');
      setFormData({
        name: '',
        sku: generateUniqueSku(products),
        stockGroup: selectedStockGroup !== 'ALL' ? selectedStockGroup : 'Primary',
        hsnCode: '',
        barcode: '',
        barcodeType: 'Code 128',
        additionalBarcodes: [],
        unit: 'Pcs',
        openingStock: 0,
        stockQuantity: 0,
        purchasePrice: 0,
        salesPrice: 0,
        gstRate: 18
      });
      setIsModalOpen(true);
    };

    const onCtrlA = (ev: Event) => {
      if (document.querySelector('[data-global-modal="true"]')) return;
      if (isModalOpen && !isCreatingUnitInline && !isCreatingStockGroupInline) {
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
  }, [isModalOpen, isCreatingUnitInline, isCreatingStockGroupInline, isScannerModalOpen, isImportModalOpen, deletingProduct, selectedSummaryProduct, selectedIndex, filteredProducts, isGroupListView, displayStockGroupNames, selectedStockGroup, navigate, products]);
  
  useEffect(() => {
    if (searchParams.get('action') === 'create') {
      setEditingId(null);
      setAdditionalBarcodeInput('');
      setFormData({
        name: '',
        sku: generateUniqueSku(products),
        stockGroup: 'Primary',
        hsnCode: '',
        barcode: '',
        barcodeType: 'Code 128',
        additionalBarcodes: [],
        unit: 'Pcs',
        openingStock: 0,
        stockQuantity: 0,
        purchasePrice: 0,
        salesPrice: 0,
        gstRate: 18
      });
      setIsModalOpen(true);
      // Clear the param after opening
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('action');
      setSearchParams(newParams, { replace: true });
    }
  }, [searchParams]);

  const [formData, setFormData] = useState<Partial<Product>>({
    name: '',
    sku: '',
    hsnCode: '',
    barcode: '',
    barcodeType: 'Code 128',
    additionalBarcodes: [],
    unit: 'Pcs',
    openingStock: 0,
    stockQuantity: 0,
    purchasePrice: 0,
    salesPrice: 0,
    gstRate: 18,
    decimalPlaces: 0
  });

  const mergedUnitOptions = useMemo(() => {
    const map = new Map<string, { symbol: string; formalName: string; decimalPlaces: number }>();
    DEFAULT_UNIT_OPTIONS.forEach(u => {
      map.set(u.symbol.toLowerCase(), u);
    });
    units.forEach(u => {
      if (u.symbol?.trim()) {
        map.set(u.symbol.trim().toLowerCase(), {
          symbol: u.symbol.trim(),
          formalName: u.formalName?.trim() || u.symbol.trim(),
          decimalPlaces: Number(u.decimalPlaces) || 0
        });
      }
    });
    if (formData.unit?.trim() && !map.has(formData.unit.trim().toLowerCase())) {
      map.set(formData.unit.trim().toLowerCase(), {
        symbol: formData.unit.trim(),
        formalName: formData.unit.trim(),
        decimalPlaces: Number(formData.decimalPlaces) || 0
      });
    }
    return Array.from(map.values());
  }, [units, formData.unit, formData.decimalPlaces]);

  useEffect(() => {
    if (!activeCompany?.id) return;

    const conditions = [{ field: 'companyId' as const, operator: '==' as const, value: activeCompany.id }];

    const unsubscribe = dataService.onSnapshotCollection<Product>(
      'products',
      conditions,
      (fetchedProducts) => {
        setProducts(fetchedProducts);
        setError(null);
      },
      (error: any) => {
        if (error?.code === 'permission-denied' || error?.message?.includes('insufficient permissions')) return;
        console.error('Inventory: Error fetching products:', error);
        if (error.code === 'failed-precondition' && error.message.includes('index')) {
          const match = error.message.match(/https:\/\/console\.firebase\.google\.com[^\s]*/);
          if (match) {
            setError(`A database index is missing. [Click here to create it](${match[0]})`);
          } else {
            setError('A database index is missing. Please check the browser console for the setup link.');
          }
        } else {
          setError(error.message);
        }
      }
    );

    const unsubV = dataService.onSnapshotCollection<Voucher>(
      'vouchers',
      conditions,
      (fetchedVouchers) => setVouchers(fetchedVouchers),
      () => {}
    );

    const unsubG = dataService.onSnapshotCollection<Godown>(
      'godowns',
      conditions,
      (fetchedGodowns) => setGodowns(fetchedGodowns),
      () => {}
    );

    const unsubU = dataService.onSnapshotCollection<UnitMaster>(
      'units',
      conditions,
      (fetchedUnits) => setUnits(fetchedUnits || []),
      () => {}
    );

    const unsubSG = dataService.onSnapshotCollection<any>(
      'stockGroups',
      conditions,
      (fetchedSG) => setStockGroups(fetchedSG || []),
      () => {}
    );

    return () => {
      unsubscribe();
      unsubV();
      unsubG();
      unsubU();
      unsubSG();
    };
  }, [activeCompany?.id]);

  const handleCreateInlineUnit = async () => {
    const symbol = newUnitData.symbol.trim();
    if (!symbol) {
      toast.error('Please enter a unit symbol (e.g. Pkt, Doz, Tin)');
      newUnitSymbolRef.current?.focus();
      return;
    }
    if (!activeCompany?.id) return;

    const existingCustom = units.find(u => u.symbol.trim().toLowerCase() === symbol.toLowerCase());
    if (existingCustom) {
      setFormData(prev => ({
        ...prev,
        unit: existingCustom.symbol,
        decimalPlaces: Number(existingCustom.decimalPlaces) || 0
      }));
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      toast.success(`Unit "${existingCustom.symbol}" selected`);
      return;
    }

    setSavingNewUnit(true);
    try {
      const uid = auth.currentUser?.uid || 'user';
      const payload: Omit<UnitMaster, 'id'> = {
        symbol,
        formalName: newUnitData.formalName.trim() || symbol,
        uqc: 'OTH-OTHERS',
        decimalPlaces: Number(newUnitData.decimalPlaces) || 0,
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('units', payload);
      const createdUnit: UnitMaster = { ...payload, id: res.id };
      setUnits(prev => {
        const exists = prev.some(u => u.id === res.id || u.symbol.trim().toLowerCase() === symbol.toLowerCase());
        return exists ? prev : [...prev, createdUnit];
      });
      setFormData(prev => ({
        ...prev,
        unit: createdUnit.symbol,
        decimalPlaces: createdUnit.decimalPlaces
      }));
      setIsCreatingUnitInline(false);
      setNewUnitData({ symbol: '', formalName: '', decimalPlaces: 0 });
      toast.success(`Unit "${createdUnit.symbol}" created & selected`);
    } catch (err: any) {
      console.error('Error creating unit inline:', err);
      toast.error('Failed to create unit');
    } finally {
      setSavingNewUnit(false);
    }
  };

  const handleCreateInlineStockGroup = async () => {
    const groupName = newStockGroupName.trim();
    if (!groupName) {
      toast.error('Please enter a stock group name (e.g. Electronics)');
      newStockGroupRef.current?.focus();
      return;
    }
    if (!activeCompany?.id) return;

    setSavingNewStockGroup(true);
    try {
      const uid = auth.currentUser?.uid || 'user';
      const payload = {
        name: groupName,
        parentGroup: 'Primary',
        companyId: activeCompany.id,
        createdBy: uid,
        createdAt: new Date().toISOString()
      };
      const res = await dataService.addDocument('stockGroups', payload);
      const createdGroup = { ...payload, id: res.id };
      setStockGroups(prev => {
        const exists = prev.some((g: any) => g.id === res.id || g.name.trim().toLowerCase() === groupName.toLowerCase());
        return exists ? prev : [...prev, createdGroup];
      });
      setFormData(prev => ({ ...prev, stockGroup: createdGroup.name }));
      setIsCreatingStockGroupInline(false);
      setNewStockGroupName('');
      toast.success(`Stock Group "${createdGroup.name}" created and selected!`);
    } catch (err: any) {
      console.error('Error creating stock group inline:', err);
      toast.error('Failed to create stock group: ' + err.message);
    } finally {
      setSavingNewStockGroup(false);
    }
  };

  const liveProductStocks = useMemo(
    () => calculateProductStocks(products, vouchers, godowns),
    [products, vouchers, godowns]
  );

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeCompany?.id) return;

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        setImporting(true);
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws) as any[];

        const uid = auth.currentUser?.uid || authService.getUser()?.uid;
        if (!uid) return;

        let successCount = 0;
        let errorCount = 0;

        const existingNames = new Set(products.map(p => p.name.trim().toLowerCase()));
        const existingPool: Product[] = [...products];

        for (const row of data) {
          try {
            const rawName = String(row['Product Name'] || row['name'] || '').trim();
            const rawSku = String(row['SKU'] || row['SKU Code'] || row['sku'] || '').trim();
            const rawBarcode = String(row['Barcode'] || row['Barcode Number'] || row['barcode'] || '').trim();
            const rawBarcodeType = String(row['Barcode Type'] || row['barcodeType'] || 'Code 128').trim();
            const validBarcodeType: BarcodeType = BARCODE_TYPES.includes(rawBarcodeType as BarcodeType)
              ? (rawBarcodeType as BarcodeType)
              : 'Code 128';
            const rawAdditional = String(row['Additional Barcodes'] || row['additionalBarcodes'] || '').trim();
            const parsedAdditional = rawAdditional
              ? rawAdditional.split(/[,;|]+/).map((s) => s.trim()).filter(Boolean)
              : [];

            const finalSku = rawSku || generateUniqueSku(existingPool, rawName);

            const product: Omit<Product, 'id'> = {
              name: rawName,
              sku: finalSku,
              hsnCode: String(row['HSN Code'] || row['hsnCode'] || ''),
              barcode: rawBarcode,
              barcodeType: validBarcodeType,
              additionalBarcodes: parsedAdditional,
              unit: row['Unit'] || row['unit'] || 'Pcs',
              openingStock: Number(row['Opening Stock'] || row['openingStock'] || 0),
              stockQuantity: Number(row['Current Stock'] || row['stockQuantity'] || row['openingStock'] || 0),
              purchasePrice: Number(row['Purchase Price'] || row['purchasePrice'] || 0),
              salesPrice: Number(row['Sales Price'] || row['salesPrice'] || 0),
              gstRate: Number(row['GST Rate'] || row['gstRate'] || 18),
              decimalPlaces: Number(row['Decimal Places'] || row['decimalPlaces'] || 0),
              companyId: activeCompany.id,
              createdBy: uid,
              createdAt: new Date().toISOString()
            };

            const trimmedName = product.name.toLowerCase();
            if (!product.name || !trimmedName) {
              errorCount++;
              continue;
            }

            if (existingNames.has(trimmedName)) {
              errorCount++;
              continue;
            }

            const dup = findDuplicateSkuOrBarcode(existingPool, {
              sku: product.sku,
              barcode: product.barcode,
              additionalBarcodes: product.additionalBarcodes,
            });
            if (dup) {
              errorCount++;
              continue;
            }

            existingNames.add(trimmedName);
            existingPool.push(product as Product);

            if (isDemoMode() || isElectronEnvironment()) {
              await dataService.addDocument('products', product);
            } else {
              await addDoc(collection(db, 'products'), product);
            }
            successCount++;
          } catch (err) {
            console.error('Error importing row:', err);
            errorCount++;
          }
        }

        toast.success(`Imported ${successCount} products successfully! ${errorCount > 0 ? `${errorCount} rows failed.` : ''}`);
        setIsImportModalOpen(false);
      } catch (err: any) {
        console.error('Import error:', err);
        toast.error('Failed to import products: ' + err.message);
      } finally {
        setImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  const downloadTemplate = () => {
    const template = [
      {
        'Product Name': 'Sample Product',
        'SKU Code': 'SAM-0001',
        'HSN Code': '123456',
        'Barcode Type': 'Code 128',
        'Barcode': 'SA10002345',
        'Additional Barcodes': '8901234567890, 8901234567891',
        'Unit': 'Pcs',
        'Opening Stock': 100,
        'Current Stock': 100,
        'Purchase Price': 500,
        'Sales Price': 750,
        'GST Rate': 18,
        'Decimal Places': 0
      }
    ];
    const ws = XLSX.utils.json_to_sheet(template);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template');
    XLSX.writeFile(wb, 'inventory_import_template.xlsx');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const uid = auth.currentUser?.uid || authService.getUser()?.uid;
      if (!uid || !activeCompany?.id) return;

      const trimmedName = formData.name?.trim().toLowerCase();
      if (!trimmedName) {
        toast.error('Product name cannot be empty');
        return;
      }

      const duplicateExists = products.some(
        p => p.name.trim().toLowerCase() === trimmedName && p.id !== editingId
      );

      if (duplicateExists) {
        toast.error(`A stock item with the name '${formData.name}' already exists!`);
        return;
      }

      const normalizedSku = String(formData.sku || '').trim() || generateUniqueSku(products, formData.name);
      const normalizedBarcode = String(formData.barcode || '').trim();
      const normalizedBarcodeType: BarcodeType = formData.barcodeType && BARCODE_TYPES.includes(formData.barcodeType)
        ? formData.barcodeType
        : 'Code 128';
      const normalizedAdditional = Array.isArray(formData.additionalBarcodes)
        ? Array.from(new Set(formData.additionalBarcodes.map((b) => String(b || '').trim()).filter(Boolean)))
        : [];

      const skuBarcodeConflict = findDuplicateSkuOrBarcode(products, {
        sku: normalizedSku,
        barcode: normalizedBarcode,
        additionalBarcodes: normalizedAdditional,
        excludeId: editingId,
      });

      if (skuBarcodeConflict) {
        toast.error(skuBarcodeConflict.message);
        return;
      }

      const useLocalStore = isDemoMode() || isElectronEnvironment();
      const openingQtyNum = Number(formData.openingStock) || 0;

      if (editingId) {
        const updatePayload = {
          ...formData,
          sku: normalizedSku,
          barcode: normalizedBarcode,
          barcodeType: normalizedBarcodeType,
          additionalBarcodes: normalizedAdditional,
          openingStock: openingQtyNum,
          stockQuantity: Number(formData.stockQuantity) || 0,
          purchasePrice: Number(formData.purchasePrice) || 0,
          salesPrice: Number(formData.salesPrice) || 0,
          gstRate: Number(formData.gstRate) || 0,
          decimalPlaces: Number(formData.decimalPlaces) || 0,
          enableBom: !!formData.enableBom,
          bom: formData.enableBom ? (formData.bom || []).filter(b => b.productId && b.quantity > 0) : null
        };
        if (useLocalStore) {
          await dataService.updateDocument('products', editingId, updatePayload);
        } else {
          await updateDoc(doc(db, 'products', editingId), updatePayload);
        }
      } else {
        const newPayload = {
          ...formData,
          sku: normalizedSku,
          barcode: normalizedBarcode,
          barcodeType: normalizedBarcodeType,
          additionalBarcodes: normalizedAdditional,
          stockQuantity: openingQtyNum,
          openingStock: openingQtyNum,
          purchasePrice: Number(formData.purchasePrice) || 0,
          salesPrice: Number(formData.salesPrice) || 0,
          gstRate: Number(formData.gstRate) || 0,
          decimalPlaces: Number(formData.decimalPlaces) || 0,
          createdBy: uid,
          companyId: activeCompany.id,
          createdAt: new Date().toISOString(),
          enableBom: !!formData.enableBom,
          bom: formData.enableBom ? (formData.bom || []).filter(b => b.productId && b.quantity > 0) : null
        };
        if (useLocalStore) {
          await dataService.addDocument('products', newPayload);
        } else {
          await addDoc(collection(db, 'products'), newPayload);
        }
      }
      setIsModalOpen(false);
      setEditingId(null);
      setAdditionalBarcodeInput('');
      setFormData({
        name: '',
        sku: '',
        stockGroup: 'Primary',
        hsnCode: '',
        barcode: '',
        barcodeType: 'Code 128',
        additionalBarcodes: [],
        unit: 'Pcs',
        openingStock: 0,
        stockQuantity: 0,
        purchasePrice: 0,
        salesPrice: 0,
        gstRate: 18,
        decimalPlaces: 0
      });
      toast.success(editingId ? 'Product updated successfully' : 'Product created successfully');
    } catch (error) {
      console.error('Error saving product:', error);
      toast.error('Failed to save product');
    }
  };

  const handleDelete = async (_product: Product) => {
    toast.error('Stock items cannot be deleted');
    setDeletingProduct(null);
  };

  const handleEdit = (product: Product) => {
    setAdditionalBarcodeInput('');
    setFormData({
      ...product,
      sku: product.sku || '',
      barcode: product.barcode || '',
      barcodeType: product.barcodeType || 'Code 128',
      additionalBarcodes: Array.isArray(product.additionalBarcodes) ? [...product.additionalBarcodes] : [],
      openingStock: product.openingStock ?? 0,
      stockQuantity: product.stockQuantity ?? 0,
      decimalPlaces: product.decimalPlaces ?? 0,
      enableBom: product.enableBom ?? false,
      bom: product.bom ?? []
    });
    setEditingId(product.id!);
    setIsModalOpen(true);
  };

  return (
    <div
      ref={mainContainerRef}
      tabIndex={0}
      className="h-full flex flex-col bg-white overflow-hidden outline-none font-sans text-slate-900"
    >
      {error && (
        <div className="m-4 p-4 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-start gap-3 no-print">
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-bold mb-1">Database Error</p>
            {error.includes('https://console.firebase.google.com') ? (
              <p className="text-sm">
                This page requires a composite index to display data. 
                <a 
                  href={error.match(/https:\/\/console\.firebase\.google\.com[^\s]*/)?.[0]} 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="block mt-2 font-bold underline hover:text-rose-800"
                >
                  Click here to create the required index in Firebase Console
                </a>
              </p>
            ) : (
              <p className="text-sm">{error}</p>
            )}
          </div>
        </div>
      )}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="bg-white dark:bg-[#0f1f33] border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 text-slate-900 dark:text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-teal-50 dark:bg-teal-500/15 border border-teal-200/80 dark:border-teal-500/30 text-teal-800 dark:text-teal-300 text-[10.5px] font-bold uppercase tracking-tight shrink-0">
              Inventory
            </span>
            <h2 className="text-[13.5px] font-bold tracking-tight text-slate-900 dark:text-white truncate">{t('list_of_stock_items')}</h2>
            <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums">({filteredProducts.length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                data-global-search="true"
                placeholder="Search name, SKU, barcode, HSN (Ctrl+F)..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-400 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-medium outline-none w-56 focus:border-teal-600 focus:bg-white dark:focus:bg-slate-900"
              />
            </div>

            <button 
              onClick={() => navigate(-1)}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1 cursor-pointer"
              title="Back (Esc)"
            >
              <ArrowLeft size={13} />
              <span>Esc</span>
            </button>
            
            <button 
              onClick={downloadTemplate}
              className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              title={t('download_excel_template')}
            >
              <FileText size={13} />
              <span>{t('template')}</span>
            </button>
            
            <div className="relative">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleImport}
                accept=".xlsx, .xls"
                className="hidden"
              />
              <button 
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {importing ? (
                  <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-teal-700"></div>
                ) : (
                  <Upload size={13} />
                )}
                <span>{t('import')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsBarcodeLookupOpen(true)}
              className="bg-teal-600 hover:bg-teal-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Scan Barcode to Find or Link Stock Item"
            >
              <ScanLine size={14} />
              <span>Scan Barcode</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setBarcodeModalProductId(null);
                setIsBarcodeModalOpen(true);
              }}
              className="bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Print Barcode / QR Sticker Labels"
            >
              <Barcode size={14} />
              <span>Print Barcodes</span>
            </button>

            <button
              type="button"
              onClick={() => setIsScannerModalOpen(true)}
              className="bg-sky-500 hover:bg-sky-600 text-white px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Scan Inventory Sheet or Price List (PDF, Photo, Excel, CSV)"
            >
              <Sparkles size={13} />
              <span>Scan Price List</span>
            </button>
            
            <button 
              onClick={() => {
                setEditingId(null);
                setAdditionalBarcodeInput('');
                setFormData({
                  name: '',
                  sku: generateUniqueSku(products),
                  stockGroup: selectedStockGroup !== 'ALL' ? selectedStockGroup : 'Primary',
                  hsnCode: '',
                  barcode: '',
                  barcodeType: 'Code 128',
                  additionalBarcodes: [],
                  unit: 'Pcs',
                  openingStock: 0,
                  stockQuantity: 0,
                  purchasePrice: 0,
                  salesPrice: 0,
                  gstRate: 18
                });
                setIsModalOpen(true);
              }}
              className="bg-amber-400 hover:bg-amber-300 text-slate-950 px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus size={14} />
              {t('add_product')}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pt-4">
          <div className="bg-white border border-slate-200/90 rounded-xl shadow-xs overflow-hidden">
            {isGroupListView ? (
              <>
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider border-b border-slate-300">
                    <tr>
                      <th className="py-3 px-4">Stock Group (Click to Open Items)</th>
                      <th className="py-3 px-4 text-center">Items</th>
                      <th className="py-3 px-4">{t('opening')}</th>
                      <th className="py-3 px-4">{t('current_stock')}</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 bg-white">
                    {displayStockGroupNames.map((groupName, gIdx) => {
                      const groupProducts = products.filter(p => resolveProductStockGroup(p) === groupName);
                      const groupTotals = groupProducts.reduce((acc, p) => {
                        const liveQty = (p.id && liveProductStocks[p.id] !== undefined)
                          ? liveProductStocks[p.id]
                          : (p.stockQuantity || 0);
                        acc.opening += (p.openingStock || 0);
                        acc.current += liveQty;
                        if (p.unit) acc.units.add(p.unit);
                        return acc;
                      }, { opening: 0, current: 0, units: new Set<string>() });
                      const unitSuffix = groupTotals.units.size === 1 ? ` ${Array.from(groupTotals.units)[0]}` : '';

                      return (
                        <tr
                          key={groupName}
                          onClick={() => {
                            setSelectedStockGroup(groupName);
                            setSelectedIndex(0);
                          }}
                          className={`transition-colors cursor-pointer select-none ${
                            selectedIndex === gIdx
                              ? 'bg-blue-50 text-slate-900 font-semibold'
                              : 'even:bg-slate-50/70 hover:bg-sky-50/70 text-slate-800'
                          }`}
                          title={`Click to view items inside ${groupName}`}
                        >
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2.5">
                              <ChevronRight size={15} className="text-blue-700 shrink-0" />
                              <Layers size={15} className="text-[#0f2942] shrink-0" />
                              <span className="font-extrabold text-[#0f2942] uppercase tracking-wide">{groupName}</span>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded bg-blue-50 text-[#0f2942] border border-blue-200 text-[11px] font-bold tabular-nums">
                              {groupProducts.length} {groupProducts.length === 1 ? 'item' : 'items'}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-slate-700 font-semibold">
                            {groupTotals.opening}{unitSuffix}
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums font-bold text-[#0f2942]">
                            {groupTotals.current}{unitSuffix}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-[#0f2942] border border-blue-200 font-bold text-[11px]">
                              <span>Open Items</span>
                              <ChevronRight size={12} />
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {displayStockGroupNames.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          {t('no_products_found')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span className="tabular-nums">{displayStockGroupNames.length} stock groups · {products.length} total items</span>
                  <span>↑↓ Select Group · Enter Open · C Create Item · Esc Back</span>
                </div>
              </>
            ) : (
              <>
                {selectedStockGroup !== 'ALL' && (
                  <div className="bg-[#163d66] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-700">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => { setSelectedStockGroup('ALL'); setSelectedIndex(0); }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/15 hover:bg-white/25 text-white border border-white/20 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        <ArrowLeft size={13} />
                        <span>All Stock Groups</span>
                      </button>
                      <span className="text-amber-300 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                        <Layers size={14} />
                        <span>Stock Group: {selectedStockGroup}</span>
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                        {filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}
                      </span>
                    </div>
                    <span className="text-[11px] text-sky-200">Esc to return to Stock Groups</span>
                  </div>
                )}
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#0f2942] text-amber-300 font-bold uppercase tracking-wider border-b border-slate-300">
                    <tr>
                      <th className="py-3 px-4">{t('product')}</th>
                      <th className="py-3 px-4">Stock Group</th>
                      <th className="py-3 px-4">{t('opening')}</th>
                      <th className="py-3 px-4">{t('current_stock')}</th>
                      <th className="py-3 px-4 text-right">{t('sales_price')}</th>
                      <th className="py-3 px-4 text-right w-44">{t('actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 bg-white">
                    {filteredProducts.map((product, index) => (
                      <tr 
                        key={product.id} 
                        className={`transition-colors cursor-pointer ${
                          selectedIndex === index 
                            ? 'bg-blue-50 text-slate-900 font-semibold' 
                            : 'even:bg-slate-50/70 hover:bg-sky-50/70 text-slate-800'
                        }`}
                        onClick={() => {
                          setSelectedIndex(index);
                          setSelectedSummaryProduct(product);
                        }}
                        onDoubleClick={() => handleEdit(product)}
                      >
                        <td className="py-2.5 px-4">
                          <div className="flex flex-col">
                            <span className="font-bold text-slate-900">{product.name}</span>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-0.5 font-mono">
                              <span>{product.hsnCode || t('no_hsn')}</span>
                              {product.sku?.trim() && (
                                <span className="text-[#0f2942] font-semibold">SKU: {product.sku}</span>
                              )}
                              <span>
                                {product.barcode?.trim() ? product.barcode : `${getProductBarcode(product)} (Auto)`}
                              </span>
                              {(product.additionalBarcodes?.length || 0) > 0 && (
                                <span className="px-1.5 py-0 rounded bg-slate-100 border border-slate-200 text-[10px] font-sans font-semibold text-slate-600">
                                  +{product.additionalBarcodes!.length} more
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 text-[#0f2942] border border-blue-200/80 text-[11px] font-bold">
                            {resolveProductStockGroup(product)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                          {(product.openingStock || 0).toFixed(product.decimalPlaces || 0)} {product.unit}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          {(() => {
                            const liveQty = (product.id && liveProductStocks[product.id] !== undefined)
                              ? liveProductStocks[product.id]
                              : (product.stockQuantity || 0);
                            return (
                              <span className={`font-bold ${liveQty < 10 ? 'text-rose-700' : 'text-emerald-700'}`}>
                                {liveQty.toFixed(product.decimalPlaces || 0)} {product.unit}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="py-2.5 px-4 text-right font-extrabold text-slate-900 font-mono tabular-nums">
                          {formatCurrency(product.salesPrice, activeCompany?.currencySymbol)}
                        </td>
                        <td className="py-2.5 px-4 text-right space-x-1.5 text-xs whitespace-nowrap">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setBarcodeModalProductId(product.id || null);
                              setIsBarcodeModalOpen(true);
                            }}
                            className="px-2 py-1 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer"
                            title="Print Barcode / QR Label"
                          >
                            <Barcode size={12} />
                          </button>
                          <button onClick={(e) => { e.stopPropagation(); setSelectedSummaryProduct(product); }} className="px-2 py-1 text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md font-bold inline-flex items-center gap-1 cursor-pointer">
                            <Eye size={12} /> Summary
                          </button>
                          <button onClick={(e) => { e.stopPropagation(); handleEdit(product); }} className="px-2 py-1 text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md font-bold cursor-pointer">
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                    {filteredProducts.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500">
                          <div className="flex flex-col items-center gap-2.5">
                            <span>
                              {selectedStockGroup !== 'ALL'
                                ? `No stock items found in Stock Group "${selectedStockGroup}"`
                                : t('no_products_found')}
                            </span>
                            {!searchTerm && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setFormData({
                                    name: '',
                                    stockGroup: selectedStockGroup !== 'ALL' ? selectedStockGroup : 'Primary',
                                    hsnCode: '',
                                    unit: 'Pcs',
                                    openingStock: 0,
                                    stockQuantity: 0,
                                    purchasePrice: 0,
                                    salesPrice: 0,
                                    gstRate: 18
                                  });
                                  setIsModalOpen(true);
                                }}
                                className="px-4 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                              >
                                <Plus size={14} />
                                <span>Add Stock Item{selectedStockGroup !== 'ALL' ? ` to ${selectedStockGroup}` : ''}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <div className="bg-[#0f2942] text-sky-200 px-4 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 font-medium">
                  <span className="tabular-nums">{filteredProducts.length} stock items displayed</span>
                  <span>↑↓ Select · Enter Edit · C Create · Esc Back</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Delete Confirmation Modal */}
      {deletingProduct && (
        <div className="fixed inset-0 bg-slate-900/55 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full overflow-hidden shadow-2xl animate-in fade-in zoom-in duration-200">
            <div className="bg-gradient-to-r from-rose-700 to-rose-800 text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-300" />
                <span>{t('delete_product')}</span>
              </h3>
              <button onClick={() => setDeletingProduct(null)} className="text-white/80 hover:text-white cursor-pointer">
                <X size={16} />
              </button>
            </div>
            
            <div className="p-5">
              <p className="text-slate-600 text-sm">
                {t('confirm_delete_product', { name: deletingProduct.name })}
              </p>

              <div className="flex justify-end gap-3 mt-6">
                <button
                  onClick={() => setDeletingProduct(null)}
                  disabled={saving}
                  className="px-4 py-2 border border-slate-300 bg-slate-100 rounded-lg font-bold text-slate-700 hover:bg-slate-200 text-xs cursor-pointer disabled:opacity-50"
                >
                  {t('cancel')}
                </button>
                <button
                  onClick={() => handleDelete(deletingProduct)}
                  disabled={saving}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  {saving ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                  ) : (
                    <>
                      <Trash2 size={15} />
                      <span>{t('delete_product')}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 w-full max-w-2xl overflow-hidden shadow-2xl rounded-xl font-sans">
            <div className="px-5 py-3.5 bg-gradient-to-r from-[#0f2942] to-[#163d66] text-white flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-amber-300 uppercase tracking-wider">{editingId ? t('edit') : t('add_product')}</h2>
              <button onClick={() => setIsModalOpen(false)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-bold cursor-pointer">
                <span>Esc</span>
                <X size={14} />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4 text-slate-800">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">Stock Group</label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingStockGroupInline(prev => !prev);
                      setTimeout(() => newStockGroupRef.current?.focus(), 60);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>{isCreatingStockGroupInline ? 'Close' : 'New Stock Group'}</span>
                  </button>
                </div>
                <select
                  value={formData.stockGroup || 'Primary'}
                  onChange={(e) => setFormData({ ...formData, stockGroup: e.target.value })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="Primary">Primary</option>
                  {stockGroups.map((sg: any) => (
                    <option key={sg.id || sg.name} value={sg.name}>{sg.name}</option>
                  ))}
                </select>
              </div>
              {isCreatingStockGroupInline && (
                <div
                  data-inline-stockgroup-panel
                  className="md:col-span-2 bg-blue-50/70 border border-blue-200 rounded-lg p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-950">Create New Stock Group (Direct Add)</span>
                    <button
                      type="button"
                      onClick={() => setIsCreatingStockGroupInline(false)}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={newStockGroupRef}
                      type="text"
                      placeholder="e.g. Electronics, Garments, Hardware"
                      value={newStockGroupName}
                      onChange={(e) => setNewStockGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleCreateInlineStockGroup();
                        }
                      }}
                      className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      disabled={savingNewStockGroup}
                      onClick={handleCreateInlineStockGroup}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-extrabold text-amber-300 bg-[#0f2942] hover:bg-[#163d66] rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <Check size={13} />
                      <span>{savingNewStockGroup ? 'Saving...' : 'Save & Select Group'}</span>
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('product_name')}</label>
                <input
                  type="text"
                  required
                  ref={firstInputRef}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="e.g. Wireless Keyboard, Cotton Shirt"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('hsn_code')}</label>
                <input
                  type="text"
                  value={formData.hsnCode}
                  onChange={(e) => setFormData({ ...formData, hsnCode: e.target.value })}
                  placeholder="e.g. 8471"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div
                data-inline-barcode-panel
                className="md:col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Barcode size={14} className="text-[#0f2942]" />
                    <span className="text-xs font-extrabold text-[#0f2942] uppercase tracking-wide">
                      SKU &amp; Barcode Details
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const chosenType = (formData.barcodeType || 'Code 128') as BarcodeType;
                        const generated = generateUniqueBarcode(products, chosenType);
                        setFormData({ ...formData, barcode: generated, barcodeType: chosenType });
                        toast.success(`Generated ${chosenType} barcode: ${generated}`);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-[#0f2942] bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors cursor-pointer"
                    >
                      <Barcode size={12} />
                      <span>Generate Barcode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBarcodeScanTarget('primary');
                        setIsFormBarcodeScannerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded-lg transition-colors cursor-pointer"
                    >
                      <ScanLine size={12} />
                      <span>Scan Barcode</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editingId) {
                          toast.info('Save this stock item first to print its barcode label.');
                          return;
                        }
                        setBarcodeModalProductId(editingId);
                        setIsBarcodeModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg transition-colors cursor-pointer"
                    >
                      <Printer size={12} />
                      <span>Print Barcode Label</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-bold text-slate-700">SKU Code</label>
                      <button
                        type="button"
                        onClick={() => setFormData({ ...formData, sku: generateUniqueSku(products, formData.name) })}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                        title="Auto-generate unique SKU"
                      >
                        <RefreshCw size={10} />
                        <span>Auto SKU</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={formData.sku || ''}
                      onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                      placeholder="Auto-generated e.g. SKU-0001"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700">Barcode Type</label>
                    <select
                      value={formData.barcodeType || 'Code 128'}
                      onChange={(e) => setFormData({ ...formData, barcodeType: e.target.value as BarcodeType })}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                    >
                      {BARCODE_TYPES.map((bt) => (
                        <option key={bt} value={bt}>{bt}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-700">Barcode Number</label>
                    <input
                      type="text"
                      value={formData.barcode || ''}
                      onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                      placeholder="Scan or enter barcode"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                {/* Multiple / Additional Barcodes */}
                <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-700">
                      Additional Barcodes (Optional)
                    </label>
                    <span className="text-[10px] text-slate-500">
                      {(formData.additionalBarcodes || []).length} extra assigned
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={additionalBarcodeInput}
                      onChange={(e) => setAdditionalBarcodeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          const code = additionalBarcodeInput.trim();
                          if (!code) return;
                          const conflict = findDuplicateSkuOrBarcode(products, {
                            barcode: formData.barcode,
                            additionalBarcodes: [...(formData.additionalBarcodes || []), code],
                            excludeId: editingId,
                          });
                          if (conflict) {
                            toast.error(conflict.message);
                            return;
                          }
                          setFormData({
                            ...formData,
                            additionalBarcodes: [...(formData.additionalBarcodes || []), code],
                          });
                          setAdditionalBarcodeInput('');
                        }
                      }}
                      placeholder="Type or scan another barcode for this item + Add"
                      className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-semibold outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const code = additionalBarcodeInput.trim();
                        if (!code) return;
                        const conflict = findDuplicateSkuOrBarcode(products, {
                          barcode: formData.barcode,
                          additionalBarcodes: [...(formData.additionalBarcodes || []), code],
                          excludeId: editingId,
                        });
                        if (conflict) {
                          toast.error(conflict.message);
                          return;
                        }
                        setFormData({
                          ...formData,
                          additionalBarcodes: [...(formData.additionalBarcodes || []), code],
                        });
                        setAdditionalBarcodeInput('');
                      }}
                      className="px-3 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap"
                    >
                      + Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBarcodeScanTarget('additional');
                        setIsFormBarcodeScannerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-teal-50 text-teal-800 border border-teal-300 rounded-lg text-xs font-bold cursor-pointer whitespace-nowrap"
                      title="Scan additional barcode using camera"
                    >
                      <ScanLine size={12} />
                      <span>Scan</span>
                    </button>
                  </div>

                  {(formData.additionalBarcodes || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(formData.additionalBarcodes || []).map((bc) => (
                        <span
                          key={bc}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-white border border-slate-300 rounded text-[11px] font-mono font-bold text-slate-800"
                        >
                          <span>{bc}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setFormData({
                                ...formData,
                                additionalBarcodes: (formData.additionalBarcodes || []).filter((item) => item !== bc),
                              })
                            }
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            aria-label={`Remove barcode ${bc}`}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">{t('unit')}</label>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreatingUnitInline(prev => !prev);
                      setTimeout(() => newUnitSymbolRef.current?.focus(), 60);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors cursor-pointer"
                  >
                    <Plus size={12} />
                    <span>{isCreatingUnitInline ? 'Close' : 'New Unit'}</span>
                  </button>
                </div>
                <select
                  value={formData.unit}
                  onChange={(e) => {
                    const newUnit = e.target.value;
                    const matchedUnit = mergedUnitOptions.find(u => u.symbol.toLowerCase() === newUnit.toLowerCase());
                    setFormData({ 
                      ...formData, 
                      unit: newUnit,
                      decimalPlaces: matchedUnit ? matchedUnit.decimalPlaces : ((newUnit === 'Kg' || newUnit === 'Ltr') ? (formData.decimalPlaces || 2) : 0)
                    });
                  }}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                >
                  {mergedUnitOptions.map((u) => (
                    <option key={u.symbol} value={u.symbol}>
                      {u.symbol}{u.formalName && u.formalName.toLowerCase() !== u.symbol.toLowerCase() ? ` (${u.formalName})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {isCreatingUnitInline && (
                <div
                  data-inline-unit-panel
                  className="md:col-span-2 bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-900">Create New Unit (Direct Add)</span>
                    <button
                      type="button"
                      onClick={() => setIsCreatingUnitInline(false)}
                      className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Symbol *</label>
                      <input
                        ref={newUnitSymbolRef}
                        type="text"
                        placeholder="e.g. Pkt, Doz, Tin"
                        value={newUnitData.symbol}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, symbol: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleCreateInlineUnit();
                          }
                        }}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Formal Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Packet, Dozen"
                        value={newUnitData.formalName}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, formalName: e.target.value }))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleCreateInlineUnit();
                          }
                        }}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Decimal Places</label>
                      <select
                        value={newUnitData.decimalPlaces}
                        onChange={(e) => setNewUnitData(prev => ({ ...prev, decimalPlaces: Number(e.target.value) }))}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs font-semibold outline-none focus:border-emerald-600"
                      >
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsCreatingUnitInline(false)}
                      className="px-3 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={savingNewUnit}
                      onClick={handleCreateInlineUnit}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-extrabold text-amber-300 bg-[#0f2942] hover:bg-[#163d66] rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      <Check size={13} />
                      <span>{savingNewUnit ? 'Saving...' : 'Save & Select Unit'}</span>
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('opening_stock')}</label>
                <input
                  type="number"
                  required
                  value={formData.openingStock}
                  onChange={(e) => setFormData({ ...formData, openingStock: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('current_stock_quantity')}</label>
                <input
                  type="number"
                  required
                  value={formData.stockQuantity}
                  onChange={(e) => setFormData({ ...formData, stockQuantity: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('purchase_price')}</label>
                <input
                  type="number"
                  value={formData.purchasePrice}
                  onChange={(e) => setFormData({ ...formData, purchasePrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('sales_price')}</label>
                <input
                  type="number"
                  value={formData.salesPrice}
                  onChange={(e) => setFormData({ ...formData, salesPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">{t('gst_rate')} (%)</label>
                <input
                  type="number"
                  value={formData.gstRate}
                  onChange={(e) => setFormData({ ...formData, gstRate: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold font-mono tabular-nums outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              {(formData.unit === 'Kg' || formData.unit === 'Ltr' || (formData.decimalPlaces || 0) > 0) && (
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">{t('number_of_decimal_places')}</label>
                  <select
                    value={formData.decimalPlaces}
                    onChange={(e) => setFormData({ ...formData, decimalPlaces: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value={0}>0</option>
                    <option value={1}>1</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                  </select>
                </div>
              )}

              {activeCompany?.enableBOM && (
                <div className="md:col-span-2 border-t border-slate-200 pt-4 mt-2 space-y-3">
                  <label className="flex items-center space-x-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="enableBomCheckbox"
                      checked={!!formData.enableBom}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setFormData({
                          ...formData,
                          enableBom: checked,
                          bom: checked ? (formData.bom?.length ? formData.bom : [{ productId: '', quantity: 1 }]) : []
                        });
                      }}
                      className="h-4 w-4 accent-[#0f2942] border-slate-300 rounded"
                    />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Define Bill of Materials (BOM) Recipe?
                    </span>
                  </label>

                  {formData.enableBom && (
                    <div className="bg-blue-50/70 p-4 border border-blue-200 rounded-xl space-y-3">
                      <p className="text-[11px] text-[#0f2942] uppercase font-extrabold tracking-wider leading-relaxed">
                        Components needed to manufacture standard 1 unit of &quot;{formData.name || 'Finished Product'}&quot;
                      </p>
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {(formData.bom || []).map((bItem, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <select
                              value={bItem.productId}
                              onChange={(e) => {
                                const newBom = [...(formData.bom || [])];
                                newBom[idx].productId = e.target.value;
                                setFormData({ ...formData, bom: newBom });
                              }}
                              className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold outline-none focus:border-[#0f2942]"
                              required
                            >
                              <option value="">-- Select Material / Component --</option>
                              {products
                                .filter(p => !editingId || p.id !== editingId)
                                .map(p => (
                                  <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                                ))}
                            </select>
                            <div className="w-28 flex items-center bg-white border border-slate-300 rounded-lg px-2 py-1">
                              <input
                                type="number"
                                placeholder="Qty"
                                value={bItem.quantity || ''}
                                min="0.000001"
                                step="any"
                                onChange={(e) => {
                                  const newBom = [...(formData.bom || [])];
                                  newBom[idx].quantity = Number(e.target.value) || 0;
                                  setFormData({ ...formData, bom: newBom });
                                }}
                                className="w-full text-xs font-bold font-mono outline-none text-right"
                                required
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const newBom = (formData.bom || []).filter((_, i) => i !== idx);
                                setFormData({ ...formData, bom: newBom });
                              }}
                              className="text-rose-600 hover:bg-rose-50 p-1.5 border border-rose-200 rounded-lg cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setFormData({
                            ...formData,
                            bom: [...(formData.bom || []), { productId: '', quantity: 1 }]
                          });
                        }}
                        className="px-3 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-[11px] uppercase font-extrabold rounded-lg transition-all cursor-pointer"
                      >
                        + Add Component Item
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="md:col-span-2 flex justify-end space-x-3 mt-4">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-5 py-2 border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 font-extrabold rounded-lg text-xs shadow-sm cursor-pointer"
                >
                  {t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {selectedSummaryProduct && activeCompany?.id && (
        <ProductSummaryModal
          product={selectedSummaryProduct}
          companyId={activeCompany.id}
          onClose={() => setSelectedSummaryProduct(null)}
          onPrintLabel={(prod) => {
            if (prod.id) {
              setSelectedSummaryProduct(null);
              setBarcodeModalProductId(prod.id);
              setIsBarcodeModalOpen(true);
            }
          }}
        />
      )}
      {activeCompany?.id && (
        <InventoryScannerModal
          isOpen={isScannerModalOpen}
          onClose={() => setIsScannerModalOpen(false)}
          companyId={activeCompany.id}
          currencySymbol={activeCompany.currencySymbol || '₹'}
          defaultTaxRate={activeCompany.defaultTaxRate ?? 18}
          products={products}
          stockGroups={stockGroups}
          units={units}
          defaultGroupName={selectedStockGroup}
        />
      )}
      {activeCompany?.id && (
        <BarcodeLabelModal
          isOpen={isBarcodeModalOpen}
          onClose={() => {
            setIsBarcodeModalOpen(false);
            setBarcodeModalProductId(null);
          }}
          products={products}
          initialSelectedProductId={barcodeModalProductId}
          company={activeCompany}
          onSaveBarcode={async (productId, barcode) => {
            const useLocalStore = isDemoMode() || isElectronEnvironment();
            if (useLocalStore) {
              await dataService.updateDocument('products', productId, { barcode });
            } else {
              await updateDoc(doc(db, 'products', productId), { barcode });
            }
          }}
        />
      )}
      {activeCompany?.id && (
        <CameraBarcodeScannerModal
          isOpen={isBarcodeLookupOpen}
          onClose={() => setIsBarcodeLookupOpen(false)}
          title="Scan Barcode to Find or Link Stock Item"
          products={products}
          currencySymbol={activeCompany.currencySymbol || '₹'}
          onScan={(code) => {
            const matched = findProductByScan(products, code);
            if (!matched) return false;
            setSearchTerm(matched.name);
            setSelectedStockGroup('ALL');
            setSelectedSummaryProduct(matched);
            toast.success(`Found stock item: ${matched.name}`);
            return true;
          }}
          onLinkBarcode={async (product, barcode) => {
            if (!product.id) return;
            const useLocalStore = isDemoMode() || isElectronEnvironment();
            if (useLocalStore) {
              await dataService.updateDocument('products', product.id, { barcode });
            } else {
              await updateDoc(doc(db, 'products', product.id), { barcode });
            }
            const updatedProd = { ...product, barcode };
            setProducts((prev) => prev.map((p) => (p.id === product.id ? updatedProd : p)));
            setSearchTerm(updatedProd.name);
            toast.success(`Linked "${barcode}" → ${updatedProd.name}`);
          }}
          onCreateProductWithBarcode={async (input) => {
            const uid = auth.currentUser?.uid || authService.getUser()?.uid || 'user';
            const useLocalStore = isDemoMode() || isElectronEnvironment();
            const dup = findDuplicateSkuOrBarcode(products, { barcode: input.barcode });
            if (dup) {
              toast.error(dup.message);
              throw new Error(dup.message);
            }
            const newPayload = {
              name: input.name,
              sku: generateUniqueSku(products, input.name),
              barcode: input.barcode,
              barcodeType: 'Code 128' as BarcodeType,
              additionalBarcodes: [],
              stockGroup: 'Primary',
              hsnCode: '',
              unit: input.unit || 'Pcs',
              openingStock: 0,
              stockQuantity: 0,
              purchasePrice: Number(input.purchasePrice) || 0,
              salesPrice: Number(input.salesPrice) || 0,
              gstRate: Number(input.gstRate) || 0,
              decimalPlaces: 0,
              companyId: activeCompany.id,
              createdBy: uid,
              createdAt: new Date().toISOString(),
            };
            const res = useLocalStore
              ? await dataService.addDocument('products', newPayload)
              : await addDoc(collection(db, 'products'), newPayload);
            setProducts((prev) => (prev.some((p) => p.id === res.id) ? prev : [...prev, { ...newPayload, id: res.id }]));
            setSearchTerm(input.name);
            toast.success(`Created "${input.name}" with barcode ${input.barcode}`);
          }}
        />
      )}
      {isFormBarcodeScannerOpen && (
        <CameraBarcodeScannerModal
          isOpen={isFormBarcodeScannerOpen}
          onClose={() => setIsFormBarcodeScannerOpen(false)}
          title={barcodeScanTarget === 'primary' ? 'Scan Primary Product Barcode' : 'Scan Additional Barcode'}
          products={[]}
          onScan={(code) => {
            const clean = code.trim();
            if (!clean) return false;
            if (barcodeScanTarget === 'primary') {
              const conflict = findDuplicateSkuOrBarcode(products, {
                barcode: clean,
                additionalBarcodes: formData.additionalBarcodes,
                excludeId: editingId,
              });
              if (conflict) {
                toast.error(conflict.message);
                return false;
              }
              setFormData((prev) => ({ ...prev, barcode: clean }));
              toast.success(`Barcode captured: ${clean}`);
              return true;
            } else {
              const conflict = findDuplicateSkuOrBarcode(products, {
                barcode: formData.barcode,
                additionalBarcodes: [...(formData.additionalBarcodes || []), clean],
                excludeId: editingId,
              });
              if (conflict) {
                toast.error(conflict.message);
                return false;
              }
              setFormData((prev) => ({
                ...prev,
                additionalBarcodes: [...(prev.additionalBarcodes || []), clean],
              }));
              toast.success(`Additional barcode added: ${clean}`);
              return true;
            }
          }}
        />
      )}
    </div>
  );
}

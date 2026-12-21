import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import { X, Printer, Download, Search, Check, Sparkles, QrCode, Barcode as BarcodeIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Product, Company } from '../types';
import { formatCurrency } from '../lib/utils';
import {
  getProductBarcode,
  generateBarcodeDataUrl,
  generateQrDataUrl,
  generateUniqueBarcode,
  matchesProductSearch,
} from '../lib/barcodeUtils';

type CodeMode = 'BARCODE' | 'QR' | 'BOTH';
type LayoutPreset = 'THERMAL_50x25' | 'THERMAL_50x30' | 'THERMAL_40x30' | 'THERMAL_38x25' | 'A4_3x8' | 'A4_4x10';

interface LayoutConfig {
  id: LayoutPreset;
  label: string;
  desc: string;
  pageW: number;
  pageH: number;
  cols: number;
  rows: number;
  marginX: number;
  marginY: number;
  gapX: number;
  gapY: number;
  labelW: number;
  labelH: number;
  isThermal: boolean;
}

const LAYOUT_PRESETS: Record<LayoutPreset, LayoutConfig> = {
  THERMAL_50x25: {
    id: 'THERMAL_50x25',
    label: 'Thermal 50 × 25 mm',
    desc: 'Standard roll sticker (1 label/page)',
    pageW: 50,
    pageH: 25,
    cols: 1,
    rows: 1,
    marginX: 1.5,
    marginY: 1.2,
    gapX: 0,
    gapY: 0,
    labelW: 47,
    labelH: 22.6,
    isThermal: true,
  },
  THERMAL_50x30: {
    id: 'THERMAL_50x30',
    label: 'Thermal 50 × 30 mm',
    desc: 'Medium roll sticker (1 label/page)',
    pageW: 50,
    pageH: 30,
    cols: 1,
    rows: 1,
    marginX: 1.5,
    marginY: 1.5,
    gapX: 0,
    gapY: 0,
    labelW: 47,
    labelH: 27,
    isThermal: true,
  },
  THERMAL_40x30: {
    id: 'THERMAL_40x30',
    label: 'Thermal 40 × 30 mm',
    desc: 'Retail box sticker (1 label/page)',
    pageW: 40,
    pageH: 30,
    cols: 1,
    rows: 1,
    marginX: 1.5,
    marginY: 1.5,
    gapX: 0,
    gapY: 0,
    labelW: 37,
    labelH: 27,
    isThermal: true,
  },
  THERMAL_38x25: {
    id: 'THERMAL_38x25',
    label: 'Thermal 38 × 25 mm',
    desc: 'Compact roll sticker (1 label/page)',
    pageW: 38,
    pageH: 25,
    cols: 1,
    rows: 1,
    marginX: 1.2,
    marginY: 1.2,
    gapX: 0,
    gapY: 0,
    labelW: 35.6,
    labelH: 22.6,
    isThermal: true,
  },
  A4_3x8: {
    id: 'A4_3x8',
    label: 'A4 Sheet (3 × 8 = 24)',
    desc: 'Standard 24-up sticker sheet',
    pageW: 210,
    pageH: 297,
    cols: 3,
    rows: 8,
    marginX: 7,
    marginY: 12,
    gapX: 4,
    gapY: 2.5,
    labelW: 62.6,
    labelH: 32,
    isThermal: false,
  },
  A4_4x10: {
    id: 'A4_4x10',
    label: 'A4 Sheet (4 × 10 = 40)',
    desc: 'Small 40-up sticker sheet',
    pageW: 210,
    pageH: 297,
    cols: 4,
    rows: 10,
    marginX: 6,
    marginY: 10,
    gapX: 3,
    gapY: 2,
    labelW: 47.2,
    labelH: 25.9,
    isThermal: false,
  },
};

interface BarcodeLabelModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  initialSelectedProductId?: string | null;
  company?: Company | null;
  onSaveBarcode?: (productId: string, barcode: string) => Promise<void>;
}

interface LabelRenderItem {
  product: Product;
  code: string;
  barcodeDataUrl: string;
  qrDataUrl: string;
}

export default function BarcodeLabelModal({
  isOpen,
  onClose,
  products,
  initialSelectedProductId,
  company,
  onSaveBarcode,
}: BarcodeLabelModalProps) {
  const [search, setSearch] = useState('');
  const [selectedCopies, setSelectedCopies] = useState<Record<string, number>>({});
  const [codeMode, setCodeMode] = useState<CodeMode>('BARCODE');
  const [layoutPreset, setLayoutPreset] = useState<LayoutPreset>('A4_3x8');
  const [showCompany, setShowCompany] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showHsn, setShowHsn] = useState(false);
  const [showUnit, setShowUnit] = useState(true);
  const [previewItems, setPreviewItems] = useState<LabelRenderItem[]>([]);
  const [generating, setGenerating] = useState(false);
  const [savingCodeId, setSavingCodeId] = useState<string | null>(null);

  const currencySymbol = company?.currencySymbol || '₹';

  useEffect(() => {
    if (!isOpen) return;
    if (initialSelectedProductId) {
      setSelectedCopies({ [initialSelectedProductId]: 1 });
    } else if (products.length > 0 && Object.keys(selectedCopies).length === 0) {
      const defaults: Record<string, number> = {};
      products.slice(0, 6).forEach((p) => {
        if (p.id) defaults[p.id] = 1;
      });
      setSelectedCopies(defaults);
    }
    setSearch('');
  }, [isOpen, initialSelectedProductId]);

  const filteredProducts = useMemo(() => {
    if (!search.trim()) return products;
    return products.filter((p) => matchesProductSearch(p, search));
  }, [products, search]);

  const selectedEntries = useMemo(() => {
    const list: { product: Product; copies: number }[] = [];
    for (const p of products) {
      const qty = p.id ? selectedCopies[p.id] || 0 : 0;
      if (qty > 0) list.push({ product: p, copies: qty });
    }
    return list;
  }, [products, selectedCopies]);

  const totalLabels = useMemo(
    () => selectedEntries.reduce((sum, e) => sum + e.copies, 0),
    [selectedEntries]
  );

  // Build preview graphics (capped at first 40 visual cards so UI stays snappy)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const build = async () => {
      const items: LabelRenderItem[] = [];
      for (const { product } of selectedEntries) {
        const code = getProductBarcode(product);
        const barcodeDataUrl =
          codeMode === 'BARCODE' || codeMode === 'BOTH'
            ? generateBarcodeDataUrl(code, {
                format: product.barcodeType || undefined,
                height: 48,
                width: 2,
                displayValue: true,
                fontSize: 12,
                margin: 4,
              })
            : '';
        const qrDataUrl =
          codeMode === 'QR' || codeMode === 'BOTH'
            ? await generateQrDataUrl(code, 180)
            : '';
        items.push({ product, code, barcodeDataUrl, qrDataUrl });
      }
      if (!cancelled) setPreviewItems(items);
    };

    build();
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedEntries, codeMode]);

  const toggleProduct = (id: string) => {
    setSelectedCopies((prev) => {
      const next = { ...prev };
      if (next[id]) delete next[id];
      else next[id] = 1;
      return next;
    });
  };

  const setCopies = (id: string, qty: number) => {
    const safe = Math.max(0, Math.min(200, Math.floor(qty) || 0));
    setSelectedCopies((prev) => {
      const next = { ...prev };
      if (safe === 0) delete next[id];
      else next[id] = safe;
      return next;
    });
  };

  const handleAssignBarcode = async (product: Product) => {
    if (!product.id || !onSaveBarcode) return;
    const newCode = generateUniqueBarcode(products, product.barcodeType || 'Code 128');
    setSavingCodeId(product.id);
    try {
      await onSaveBarcode(product.id, newCode);
      toast.success(`Barcode ${newCode} saved for ${product.name}`);
    } catch {
      toast.error('Failed to save barcode');
    } finally {
      setSavingCodeId(null);
    }
  };

  const handleExportPdf = async () => {
    if (selectedEntries.length === 0) {
      toast.error('Select at least one stock item to print labels');
      return;
    }

    setGenerating(true);
    try {
      const layout = LAYOUT_PRESETS[layoutPreset];
      const doc = new jsPDF({
        orientation: layout.pageW > layout.pageH ? 'landscape' : 'portrait',
        unit: 'mm',
        format: [layout.pageW, layout.pageH],
      });

      const cache = new Map<string, LabelRenderItem>();
      for (const item of previewItems) {
        if (item.product.id) cache.set(item.product.id, item);
      }

      const flatLabels: LabelRenderItem[] = [];
      for (const { product, copies } of selectedEntries) {
        const cached = product.id ? cache.get(product.id) : undefined;
        let item = cached;
        if (!item) {
          const code = getProductBarcode(product);
          item = {
            product,
            code,
            barcodeDataUrl:
              codeMode === 'BARCODE' || codeMode === 'BOTH'
                ? generateBarcodeDataUrl(code, {
                    format: product.barcodeType || undefined,
                    height: 50,
                    width: 2,
                    displayValue: true,
                    fontSize: 12,
                    margin: 4,
                  })
                : '',
            qrDataUrl: codeMode === 'QR' || codeMode === 'BOTH' ? await generateQrDataUrl(code, 180) : '',
          };
        }
        for (let i = 0; i < copies; i++) flatLabels.push(item);
      }

      const perPage = layout.cols * layout.rows;

      flatLabels.forEach((entry, idx) => {
        if (idx > 0 && idx % perPage === 0) {
          doc.addPage([layout.pageW, layout.pageH], layout.pageW > layout.pageH ? 'landscape' : 'portrait');
        }
        const slot = idx % perPage;
        const col = slot % layout.cols;
        const row = Math.floor(slot / layout.cols);
        const x = layout.marginX + col * (layout.labelW + layout.gapX);
        const y = layout.marginY + row * (layout.labelH + layout.gapY);

        // Light border for cutting guide on A4 sheets
        if (!layout.isThermal) {
          doc.setDrawColor(210, 214, 220);
          doc.setLineWidth(0.2);
          doc.roundedRect(x, y, layout.labelW, layout.labelH, 1.2, 1.2);
        }

        const innerX = x + 1.5;
        const innerW = layout.labelW - 3;
        let curY = y + 3.1;

        // Company Name
        if (showCompany && company?.name) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(layout.isThermal ? 5.2 : 6);
          doc.setTextColor(70, 70, 70);
          doc.text(company.name.slice(0, 28).toUpperCase(), x + layout.labelW / 2, curY, { align: 'center' });
          curY += layout.isThermal ? 2.4 : 2.8;
        }

        // Product Name
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(layout.isThermal ? 6.2 : 7.2);
        doc.setTextColor(15, 23, 42);
        const maxTitleLen = layout.labelW < 42 ? 18 : 26;
        const title = entry.product.name.length > maxTitleLen
          ? `${entry.product.name.slice(0, maxTitleLen - 1)}…`
          : entry.product.name;
        doc.text(title, x + layout.labelW / 2, curY, { align: 'center' });
        curY += layout.isThermal ? 1.8 : 2.2;

        // SKU Code line
        if (showSku && entry.product.sku?.trim()) {
          doc.setFont('courier', 'bold');
          doc.setFontSize(layout.isThermal ? 4.8 : 5.5);
          doc.setTextColor(71, 85, 105);
          doc.text(`SKU: ${entry.product.sku.trim()}`, x + layout.labelW / 2, curY + 0.4, { align: 'center' });
          curY += layout.isThermal ? 2.1 : 2.3;
        }

        // Graphic area
        const footerH = showPrice || showHsn ? 3.8 : 0.8;
        const availH = Math.max(8, y + layout.labelH - curY - footerH);

        if (codeMode === 'BARCODE' && entry.barcodeDataUrl) {
          const drawH = Math.min(availH, layout.isThermal ? 10.8 : 13.5);
          doc.addImage(entry.barcodeDataUrl, 'PNG', innerX, curY, innerW, drawH);
        } else if (codeMode === 'QR' && entry.qrDataUrl) {
          const qrSize = Math.min(availH - 2.6, innerW * 0.6);
          doc.addImage(entry.qrDataUrl, 'PNG', x + (layout.labelW - qrSize) / 2, curY, qrSize, qrSize);
          doc.setFont('courier', 'bold');
          doc.setFontSize(5.5);
          doc.setTextColor(15, 23, 42);
          doc.text(entry.code, x + layout.labelW / 2, curY + qrSize + 2.2, { align: 'center' });
        } else if (codeMode === 'BOTH' && entry.barcodeDataUrl && entry.qrDataUrl) {
          const qrSize = Math.min(availH, innerW * 0.34);
          const bcW = innerW - qrSize - 1.5;
          const bcH = Math.min(availH, qrSize);
          doc.addImage(entry.qrDataUrl, 'PNG', innerX, curY + (availH - qrSize) / 2, qrSize, qrSize);
          doc.addImage(entry.barcodeDataUrl, 'PNG', innerX + qrSize + 1.5, curY + (availH - bcH) / 2, bcW, bcH);
        }

        // Price & HSN footer
        if (showPrice || showHsn) {
          const footParts: string[] = [];
          if (showPrice) {
            const safeSymbol = currencySymbol === '₹' ? 'Rs.' : currencySymbol;
            const unitTxt = showUnit && entry.product.unit ? `/${entry.product.unit}` : '';
            footParts.push(`MRP: ${safeSymbol}${(Number(entry.product.salesPrice) || 0).toFixed(2)}${unitTxt}`);
          }
          if (showHsn && entry.product.hsnCode) {
            footParts.push(`HSN: ${entry.product.hsnCode}`);
          }
          if (footParts.length > 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(layout.isThermal ? 5.6 : 6.4);
            doc.setTextColor(15, 23, 42);
            doc.text(footParts.join('  |  '), x + layout.labelW / 2, y + layout.labelH - 1.4, { align: 'center' });
          }
        }
      });

      const fileName = `Barcode_Labels_${layoutPreset}_${flatLabels.length}pcs.pdf`;
      doc.save(fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (err) {
      console.error('Barcode PDF export failed:', err);
      toast.error('Could not generate barcode PDF');
    } finally {
      setGenerating(false);
    }
  };

  const handleBrowserPrint = async () => {
    if (selectedEntries.length === 0) {
      toast.error('Select at least one stock item to print labels');
      return;
    }

    const layoutCfg = LAYOUT_PRESETS[layoutPreset];
    const cache = new Map<string, LabelRenderItem>();
    for (const item of previewItems) {
      if (item.product.id) cache.set(item.product.id, item);
    }

    const flatLabels: LabelRenderItem[] = [];
    for (const { product, copies } of selectedEntries) {
      let item = product.id ? cache.get(product.id) : undefined;
      if (!item) {
        const code = getProductBarcode(product);
        item = {
          product,
          code,
          barcodeDataUrl:
            codeMode === 'BARCODE' || codeMode === 'BOTH'
              ? generateBarcodeDataUrl(code, {
                  format: product.barcodeType || undefined,
                  height: 50,
                  width: 2,
                  displayValue: true,
                  fontSize: 12,
                  margin: 4,
                })
              : '',
          qrDataUrl: codeMode === 'QR' || codeMode === 'BOTH' ? await generateQrDataUrl(code, 180) : '',
        };
      }
      for (let i = 0; i < copies; i++) flatLabels.push(item);
    }

    const escapeHtml = (val: string) =>
      val.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));

    const safeSymbol = currencySymbol;
    const perPage = layoutCfg.cols * layoutCfg.rows;
    const pagesHtml: string[] = [];

    for (let i = 0; i < flatLabels.length; i += perPage) {
      const slice = flatLabels.slice(i, i + perPage);
      const cards = slice
        .map((entry) => {
          const companyHtml =
            showCompany && company?.name
              ? `<div class="co">${escapeHtml(company.name.toUpperCase())}</div>`
              : '';
          const titleHtml = `<div class="name">${escapeHtml(entry.product.name)}</div>`;
          const skuHtml =
            showSku && entry.product.sku?.trim()
              ? `<div class="sku">SKU: ${escapeHtml(entry.product.sku.trim())}</div>`
              : '';

          let codeHtml = '';
          if (codeMode === 'BARCODE' && entry.barcodeDataUrl) {
            codeHtml = `<img class="bc" src="${entry.barcodeDataUrl}" alt="${escapeHtml(entry.code)}" />`;
          } else if (codeMode === 'QR' && entry.qrDataUrl) {
            codeHtml = `<div class="qr-wrap"><img class="qr" src="${entry.qrDataUrl}" alt="${escapeHtml(entry.code)}" /><div class="code">${escapeHtml(entry.code)}</div></div>`;
          } else if (codeMode === 'BOTH' && entry.barcodeDataUrl && entry.qrDataUrl) {
            codeHtml = `<div class="both"><img class="qr-sm" src="${entry.qrDataUrl}" alt="${escapeHtml(entry.code)}" /><img class="bc-sm" src="${entry.barcodeDataUrl}" alt="${escapeHtml(entry.code)}" /></div>`;
          }

          const footParts: string[] = [];
          if (showPrice) {
            const unitTxt = showUnit && entry.product.unit ? `/${escapeHtml(entry.product.unit)}` : '';
            footParts.push(`MRP: ${escapeHtml(safeSymbol)}${(Number(entry.product.salesPrice) || 0).toFixed(2)}${unitTxt}`);
          }
          if (showHsn && entry.product.hsnCode) {
            footParts.push(`HSN: ${escapeHtml(entry.product.hsnCode)}`);
          }
          const footHtml = footParts.length > 0 ? `<div class="foot">${footParts.join(' &nbsp;|&nbsp; ')}</div>` : '';

          return `<div class="label">${companyHtml}${titleHtml}${skuHtml}<div class="graphic">${codeHtml}</div>${footHtml}</div>`;
        })
        .join('');

      pagesHtml.push(`<div class="page">${cards}</div>`);
    }

    const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Barcode Labels</title>
<style>
  @page { size: ${layoutCfg.pageW}mm ${layoutCfg.pageH}mm; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; background: #fff; }
  .page {
    width: ${layoutCfg.pageW}mm;
    height: ${layoutCfg.pageH}mm;
    padding: ${layoutCfg.marginY}mm ${layoutCfg.marginX}mm;
    display: grid;
    grid-template-columns: repeat(${layoutCfg.cols}, ${layoutCfg.labelW}mm);
    grid-auto-rows: ${layoutCfg.labelH}mm;
    column-gap: ${layoutCfg.gapX}mm;
    row-gap: ${layoutCfg.gapY}mm;
    page-break-after: always;
    overflow: hidden;
  }
  .page:last-child { page-break-after: auto; }
  .label {
    width: ${layoutCfg.labelW}mm;
    height: ${layoutCfg.labelH}mm;
    ${layoutCfg.isThermal ? '' : 'border: 0.2mm dashed #cbd5e1; border-radius: 1mm;'}
    padding: 1mm 1.5mm;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    text-align: center;
    overflow: hidden;
  }
  .co { font-size: ${layoutCfg.isThermal ? '4.8pt' : '5.5pt'}; font-weight: 700; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%; }
  .name { font-size: ${layoutCfg.isThermal ? '6pt' : '7pt'}; font-weight: 800; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%; }
  .sku { font-family: monospace; font-size: ${layoutCfg.isThermal ? '4.8pt' : '5.4pt'}; font-weight: 700; color: #475569; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%; }
  .graphic { flex: 1; display: flex; align-items: center; justify-content: center; width: 100%; min-height: 0; overflow: hidden; }
  .bc { max-width: 100%; max-height: 100%; object-fit: contain; }
  .qr-wrap { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; }
  .qr { max-height: calc(100% - 2.6mm); max-width: 100%; object-fit: contain; }
  .code { font-family: monospace; font-size: 5pt; font-weight: 700; margin-top: 0.3mm; }
  .both { display: flex; align-items: center; justify-content: center; gap: 1mm; width: 100%; height: 100%; }
  .qr-sm { max-height: 100%; width: 32%; object-fit: contain; }
  .bc-sm { max-height: 100%; width: 65%; object-fit: contain; }
  .foot { font-size: ${layoutCfg.isThermal ? '5.2pt' : '6pt'}; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%; }
</style>
</head>
<body>${pagesHtml.join('')}</body>
</html>`;

    const existing = document.getElementById('barcode-print-iframe');
    if (existing) existing.remove();
    const iframe = document.createElement('iframe');
    iframe.id = 'barcode-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      toast.error('Print frame could not be initialized. Use Download PDF instead.');
      return;
    }
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();

    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        window.setTimeout(() => iframe.remove(), 15000);
      }
    }, 250);
  };

  if (!isOpen) return null;

  const flatPreviewLabels = selectedEntries.flatMap(({ product, copies }) => {
    const found = previewItems.find((item) => item.product.id === product.id);
    if (!found) return [];
    return Array.from({ length: copies }, (_, idx) => ({ ...found, key: `${product.id}-${idx}` }));
  });

  const layout = LAYOUT_PRESETS[layoutPreset];

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/65 backdrop-blur-sm p-3 sm:p-5" data-global-modal="true">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden font-sans">
        {/* Header */}
        <div className="bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300">
              <BarcodeIcon size={20} />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold tracking-tight">Barcode / QR Label Printer</h2>
              <p className="text-[11px] text-sky-200 font-medium">
                {selectedEntries.length} items selected · {totalLabels} labels ready to print
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold border border-white/20 cursor-pointer"
          >
            <X size={15} />
            <span className="hidden sm:inline">Close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Panel: Item Picker & Label Config */}
          <div className="w-full lg:w-[390px] border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col bg-slate-50/70 max-h-[46vh] lg:max-h-none overflow-hidden">
            {/* Settings */}
            <div className="p-3.5 border-b border-slate-200 space-y-3 bg-white">
              <div className="grid grid-cols-3 gap-1.5">
                {([
                  { id: 'BARCODE', label: 'Barcode', icon: BarcodeIcon },
                  { id: 'QR', label: 'QR Code', icon: QrCode },
                  { id: 'BOTH', label: 'Both', icon: Sparkles },
                ] as const).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCodeMode(id)}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                      codeMode === id
                        ? 'bg-[#0f2942] text-amber-300 border-[#0f2942]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon size={13} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Label Size / Paper Format
                </label>
                <select
                  value={layoutPreset}
                  onChange={(e) => setLayoutPreset(e.target.value as LayoutPreset)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 outline-none focus:border-blue-600"
                >
                  {Object.values(LAYOUT_PRESETS).map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label} — {preset.desc}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] font-semibold text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showCompany} onChange={(e) => setShowCompany(e.target.checked)} className="rounded" />
                  <span>Company</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} className="rounded" />
                  <span>SKU Code</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="rounded" />
                  <span>MRP / Price</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showUnit} onChange={(e) => setShowUnit(e.target.checked)} className="rounded" />
                  <span>Unit</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showHsn} onChange={(e) => setShowHsn(e.target.checked)} className="rounded" />
                  <span>HSN</span>
                </label>
              </div>
            </div>

            {/* Search & Quick Select */}
            <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search item / SKU / barcode / HSN..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-medium outline-none focus:border-blue-600"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  const all: Record<string, number> = {};
                  filteredProducts.forEach((p) => {
                    if (p.id) all[p.id] = selectedCopies[p.id] || 1;
                  });
                  setSelectedCopies(all);
                }}
                className="px-2 py-1.5 text-[10px] font-bold text-[#0f2942] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setSelectedCopies({})}
                className="px-2 py-1.5 text-[10px] font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
              >
                Clear
              </button>
            </div>

            {/* Product List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/80 bg-white">
              {filteredProducts.map((product) => {
                const pid = product.id || '';
                const qty = pid ? selectedCopies[pid] || 0 : 0;
                const isSelected = qty > 0;
                const code = getProductBarcode(product);
                const isAuto = !product.barcode?.trim();

                return (
                  <div
                    key={pid || product.name}
                    className={`px-3.5 py-2.5 flex items-center gap-2.5 transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => pid && toggleProduct(pid)}
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-[#0f2942] border-[#0f2942] text-amber-300'
                          : 'bg-white border-slate-300'
                      }`}
                    >
                      {isSelected && <Check size={11} strokeWidth={3} />}
                    </button>

                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">{product.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 font-mono mt-0.5">
                        {product.sku?.trim() && (
                          <span className="text-[#0f2942] font-semibold">SKU: {product.sku}</span>
                        )}
                        <span className="truncate">{code}</span>
                        {isAuto && (
                          <span className="px-1 py-0 bg-amber-100 text-amber-800 rounded text-[9px] font-sans font-bold">
                            Auto
                          </span>
                        )}
                        {isAuto && onSaveBarcode && pid && (
                          <button
                            type="button"
                            disabled={savingCodeId === pid}
                            onClick={() => handleAssignBarcode(product)}
                            className="text-blue-700 hover:underline font-sans font-bold cursor-pointer disabled:opacity-50"
                            title="Save unique barcode to product"
                          >
                            {savingCodeId === pid ? 'Saving...' : 'Save'}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => pid && setCopies(pid, qty - 1)}
                        className="w-6 h-6 rounded border border-slate-300 bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={qty}
                        onChange={(e) => pid && setCopies(pid, Number(e.target.value))}
                        className="w-10 h-6 text-center text-xs font-bold font-mono border border-slate-300 rounded bg-white outline-none focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => pid && setCopies(pid, qty + 1)}
                        className="w-6 h-6 rounded border border-slate-300 bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredProducts.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500">No matching stock items found.</div>
              )}
            </div>
          </div>

          {/* Right Panel: Live Print Preview */}
          <div className="flex-1 flex flex-col bg-slate-200/70 overflow-hidden">
            <div className="px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between text-xs text-slate-600 shrink-0">
              <span className="font-bold text-slate-800">Live Preview ({layout.label})</span>
              <span className="text-[11px]">Showing {flatPreviewLabels.length} label{flatPreviewLabels.length === 1 ? '' : 's'}</span>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {flatPreviewLabels.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 py-14">
                  <BarcodeIcon size={40} className="text-slate-300 mb-2" />
                  <p className="text-sm font-bold text-slate-700">No labels selected</p>
                  <p className="text-xs text-slate-500 mt-0.5">Select stock items on the left to preview & print barcodes or QR labels.</p>
                </div>
              ) : (
                <div
                  id="barcode-labels-print-area"
                  className={`grid gap-2.5 mx-auto ${
                    layout.isThermal
                      ? 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 max-w-3xl'
                      : layout.cols === 4
                      ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 max-w-4xl'
                      : 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 max-w-4xl'
                  }`}
                >
                  {flatPreviewLabels.slice(0, 120).map((label) => (
                    <div
                      key={label.key}
                      className="bg-white border border-dashed border-slate-300 rounded-md p-2 flex flex-col items-center justify-between text-center shadow-2xs break-inside-avoid"
                    >
                      {showCompany && company?.name && (
                        <div className="text-[9px] font-bold uppercase tracking-wider text-slate-500 truncate w-full">
                          {company.name}
                        </div>
                      )}
                      <div className="text-[11px] font-extrabold text-slate-900 line-clamp-1 w-full">
                        {label.product.name}
                      </div>
                      {showSku && label.product.sku?.trim() && (
                        <div className="text-[9px] font-mono font-bold text-slate-500 truncate w-full">
                          SKU: {label.product.sku}
                        </div>
                      )}

                      <div className="my-1 flex items-center justify-center gap-2 w-full min-h-[44px]">
                        {(codeMode === 'QR' || codeMode === 'BOTH') && label.qrDataUrl && (
                          <div className="flex flex-col items-center shrink-0">
                            <img src={label.qrDataUrl} alt={label.code} className={codeMode === 'QR' ? 'w-16 h-16 object-contain' : 'w-12 h-12 object-contain'} />
                            {codeMode === 'QR' && (
                              <span className="text-[9px] font-mono font-bold text-slate-800 mt-0.5">{label.code}</span>
                            )}
                          </div>
                        )}
                        {(codeMode === 'BARCODE' || codeMode === 'BOTH') && label.barcodeDataUrl && (
                          <img
                            src={label.barcodeDataUrl}
                            alt={label.code}
                            className="max-h-12 max-w-full object-contain flex-1 min-w-0"
                          />
                        )}
                      </div>

                      {(showPrice || showHsn) && (
                        <div className="text-[10px] font-extrabold text-slate-900 flex items-center justify-center gap-2 flex-wrap leading-tight">
                          {showPrice && (
                            <span>
                              MRP: {formatCurrency(label.product.salesPrice || 0, currencySymbol)}
                              {showUnit && label.product.unit ? `/${label.product.unit}` : ''}
                            </span>
                          )}
                          {showHsn && label.product.hsnCode && (
                            <span className="text-slate-600 font-mono font-semibold">HSN: {label.product.hsnCode}</span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                  {flatPreviewLabels.length > 120 && (
                    <div className="col-span-full text-center text-xs text-slate-600 py-2 font-semibold">
                      +{flatPreviewLabels.length - 120} more labels will be included in the downloaded PDF.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-[11px] text-slate-500 font-medium">
            Tip: For thermal printers, use <span className="font-bold text-slate-700">Download PDF</span> or direct <span className="font-bold text-slate-700">Print Sheet</span>.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={totalLabels === 0}
              onClick={handleBrowserPrint}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0f2942] hover:bg-[#163d66] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <Printer size={14} />
              <span>Print Sheet</span>
            </button>
            <button
              type="button"
              disabled={totalLabels === 0 || generating}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold cursor-pointer disabled:opacity-50"
            >
              <Download size={14} />
              <span>{generating ? 'Generating PDF...' : `Download PDF (${totalLabels})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

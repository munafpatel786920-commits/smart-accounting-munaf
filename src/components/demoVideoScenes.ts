import type React from 'react';
import {
  LogIn,
  Building2,
  LayoutGrid,
  BookOpen,
  Package,
  FilePlus2,
  GitBranch,
  Scale,
  BarChart3,
  Landmark,
  Sparkles
} from 'lucide-react';

export type LangCode = 'en' | 'hi' | 'gu';

export type SceneId =
  | 'login'
  | 'create-company'
  | 'gateway-dashboard'
  | 'masters'
  | 'inventory'
  | 'voucher-entry'
  | 'order-processing'
  | 'budgets-scenarios'
  | 'reports'
  | 'brs'
  | 'payroll-settings-ai';

export interface DemoStepCopy {
  stepBadge: string;
  caption: string;
}

export interface DemoScene {
  id: SceneId;
  durationSec: number;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  title: Record<LangCode, string>;
  subtitle: Record<LangCode, string>;
  steps: {
    at: number;
    copy: Record<LangCode, DemoStepCopy>;
  }[];
  narration: Record<LangCode, string>;
}

export const DEMO_SCENES: DemoScene[] = [
  {
    id: 'login',
    durationSec: 15,
    icon: LogIn,
    title: {
      en: '1. Login & License Hub',
      hi: '1. Login aur License Hub',
      gu: '1. Login અને License Hub'
    },
    subtitle: {
      en: 'Demo Mode, Activate License & Sign In',
      hi: 'Demo Mode, License Activate व Sign In',
      gu: 'Demo Mode, License Activate અને Sign In'
    },
    narration: {
      en: 'First, on the login screen you can start in Demo Mode, activate a license key, reactivate an existing license, or click Sign In directly. Enter your email and password and click Login to open the app.',
      hi: 'सबसे पहले Login स्क्रीन पर आप Demo Mode चुन सकते हैं, नया License Activate कर सकते हैं, या Sign In directly पर क्लिक करके Email और Password डालें और Login दबाएं।',
      gu: 'સૌથી પહેલા Login સ્ક્રીન પર Demo Mode પસંદ કરો, License Activate કરો, અથવા Sign In directly પર ક્લિક કરી Email અને Password નાખી Login દબાવો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Open Sign In', caption: 'Choose Demo Mode, Activate License, Reactivate, or click "Sign In directly".' },
          hi: { stepBadge: 'स्टेप 1/4: Sign In खोलें', caption: 'Demo Mode, Activate License, Reactivate या "Sign In directly" चुनें।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Sign In ખોલો', caption: 'Demo Mode, Activate License, Reactivate કે "Sign In directly" પસંદ કરો.' }
        }
      },
      {
        at: 0.28,
        copy: {
          en: { stepBadge: 'Step 2/4: Enter Email', caption: 'Type your registered email ID in the Email box.' },
          hi: { stepBadge: 'स्टेप 2/4: Email डालें', caption: 'Email बॉक्स में अपना रजिस्टर्ड Email ID टाइप करें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Email લખો', caption: 'Email બોક્સમાં તમારું રજિસ્ટર્ડ Email ID લખો.' }
        }
      },
      {
        at: 0.56,
        copy: {
          en: { stepBadge: 'Step 3/4: Password & Login', caption: 'Type your password and click the Login button.' },
          hi: { stepBadge: 'स्टेप 3/4: Password व Login', caption: 'Password डालकर Login बटन पर क्लिक करें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Password અને Login', caption: 'Password નાખી Login બટન પર ક્લિક કરો.' }
        }
      },
      {
        at: 0.8,
        copy: {
          en: { stepBadge: 'Step 4/4: Logged In!', caption: 'Verified! Your Smart Accounting workspace opens immediately.' },
          hi: { stepBadge: 'स्टेप 4/4: Login सफल!', caption: 'वेरिफाई हो गया! अब आपका Smart Accounting वर्कस्पेस खुल जाता है।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: Login સફળ!', caption: 'વેરિફાય થયું! હવે તમારું Smart Accounting વર્કસ્પેસ ખુલી જાય છે.' }
        }
      }
    ]
  },
  {
    id: 'create-company',
    durationSec: 16,
    icon: Building2,
    title: {
      en: '2. Create New Company',
      hi: '2. Naya Company Create',
      gu: '2. નવી કંપની બનાવો'
    },
    subtitle: {
      en: 'Name, Country, State, GSTIN & FY',
      hi: 'Name, State, GSTIN और Financial Year',
      gu: 'Name, State, GSTIN અને Financial Year'
    },
    narration: {
      en: 'Open Company Management and click Create New Company. Enter your Company Name, Country, State, GSTIN, and Financial Year, enable features like Inventory, GST and Batches, and click Create Company.',
      hi: 'Company Management खोलें और Create New Company दबाएं। Company Name, Country, State, GSTIN और Financial Year भरें और Create Company क्लिक करके उसे एक्टिव करें।',
      gu: 'Company Management ખોલો અને Create New Company દબાવો. Company Name, Country, State, GSTIN અને Financial Year ભરી Create Company ક્લિક કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Create New Company', caption: 'Open Company Management and click "Create New Company".' },
          hi: { stepBadge: 'स्टेप 1/4: नया कंपनी बटन', caption: 'Company Management में "Create New Company" बटन पर क्लिक करें।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: નવી કંપની બટન', caption: 'Company Management માં "Create New Company" પર ક્લિક કરો.' }
        }
      },
      {
        at: 0.22,
        copy: {
          en: { stepBadge: 'Step 2/4: Company Details', caption: 'Type Company Name, choose Country (India), and set State.' },
          hi: { stepBadge: 'स्टेप 2/4: कंपनी की जानकारी', caption: 'Company Name टाइप करें, Country और State (Gujarat) चुनें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: કંપનીની વિગત', caption: 'Company Name લખો, Country અને State (Gujarat) પસંદ કરો.' }
        }
      },
      {
        at: 0.52,
        copy: {
          en: { stepBadge: 'Step 3/4: GSTIN & FY', caption: 'Enter GSTIN, Financial Year, and confirm Inventory, GST & Batch toggles.' },
          hi: { stepBadge: 'स्टेप 3/4: GSTIN और FY', caption: 'GSTIN और Financial Year भरें तथा Inventory, GST, Batch चालू रखें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: GSTIN અને FY', caption: 'GSTIN અને Financial Year ભરો તથા Inventory, GST, Batch ચાલુ રાખો.' }
        }
      },
      {
        at: 0.78,
        copy: {
          en: { stepBadge: 'Step 4/4: Company Active!', caption: 'Saved! Your new company is now Active and ready for entries.' },
          hi: { stepBadge: 'स्टेप 4/4: कंपनी Active!', caption: 'नई कंपनी सेव होकर Active हो गई — अब आप एंट्री शुरू कर सकते हैं।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: કંપની Active!', caption: 'નવી કંપની સેવ થઈ Active થઈ ગઈ — હવે એન્ટ્રી શરૂ કરી શકો છો.' }
        }
      }
    ]
  },
  {
    id: 'gateway-dashboard',
    durationSec: 15,
    icon: LayoutGrid,
    title: {
      en: '3. Gateway & Dashboard',
      hi: '3. Gateway aur Dashboard',
      gu: '3. Gateway અને Dashboard'
    },
    subtitle: {
      en: 'Live KPIs, Shortcuts & Quick Entry',
      hi: 'Live KPIs, Shortcuts और Quick Entry',
      gu: 'Live KPIs, Shortcuts અને Quick Entry'
    },
    narration: {
      en: 'Use the Gateway menu with single-key shortcuts like V for Vouchers, P for Profit and Loss, and B for Balance Sheet. Your Dashboard shows live Sales, Profit, Stock Value, Cash balance, and 1-click Quick Entry.',
      hi: 'Gateway मेनू में V से Vouchers, P से Profit & Loss और B से Balance Sheet सीधे खुलते हैं। Dashboard पर Live Sales, Profit, Stock Value, Cash और Quick Entry बटन मिलते हैं।',
      gu: 'Gateway મેનૂમાં V થી Vouchers, P થી Profit & Loss અને B થી Balance Sheet સીધા ખુલે છે. Dashboard પર Live KPIs અને Quick Entry બટન મળે છે.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Gateway Menu', caption: 'Navigate like Tally using shortcuts: C Create, V Vouchers, B Balance Sheet, P P&L.' },
          hi: { stepBadge: 'स्टेप 1/4: Gateway मेनू', caption: 'शॉर्टकट से काम करें: C Create, V Vouchers, B Balance Sheet, P P&L।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Gateway મેનૂ', caption: 'શોર્ટકટ વાપરો: C Create, V Vouchers, B Balance Sheet, P P&L.' }
        }
      },
      {
        at: 0.34,
        copy: {
          en: { stepBadge: 'Step 2/4: Open Dashboard', caption: 'Click Dashboard to see live Sales, Net Profit, Stock Value, and Cash & Bank.' },
          hi: { stepBadge: 'स्टेप 2/4: Dashboard खोलें', caption: 'Dashboard पर Sales, Net Profit, Stock Value और Cash & Bank लाइव दिखते हैं।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Dashboard ખોલો', caption: 'Dashboard પર Sales, Net Profit, Stock Value અને Cash લાઇવ દેખાય છે.' }
        }
      },
      {
        at: 0.68,
        copy: {
          en: { stepBadge: 'Step 3/4: Quick Entry & Go To', caption: 'Use Quick Entry for 1-click bills or press Alt+G (Go To) to jump anywhere.' },
          hi: { stepBadge: 'स्टेप 3/4: Quick Entry व Go To', caption: 'Quick Entry से 1 क्लिक में बिल बनाएं या Alt+G (Go To) से कहीं भी जाएं।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Quick Entry અને Go To', caption: 'Quick Entry થી 1 ક્લિકમાં બિલ બનાવો કે Alt+G થી ક્યાંય પણ જાઓ.' }
        }
      }
    ]
  },
  {
    id: 'masters',
    durationSec: 16,
    icon: BookOpen,
    title: {
      en: '4. Groups, Ledgers & Cost Centres',
      hi: '4. Groups, Ledgers व Cost Centres',
      gu: '4. Groups, Ledgers અને Cost Centres'
    },
    subtitle: {
      en: 'Parties, Banks, Taxes & Branches',
      hi: 'पार्टी, बैंक, GST और ब्रांच/डिपार्टमेंट',
      gu: 'પાર્ટી, બેંક, GST અને બ્રાન્ચ/ડિપાર્ટમેન્ટ'
    },
    narration: {
      en: 'Under Masters, organize Account Groups, create Ledgers for Customers, Suppliers, Banks, Sales, Purchases and Taxes with GSTIN and opening balances, and add Cost Centres to track branch or project profitability.',
      hi: 'Masters के अंदर Account Groups व्यवस्थित करें, ग्राहक, सप्लायर, बैंक और टैक्स के Ledgers GSTIN व Opening Balance सहित बनाएं, और Cost Centres से ब्रांच या प्रोजेक्ट खर्च ट्रैक करें।',
      gu: 'Masters માં Account Groups બનાવો, ગ્રાહક, સપ્લાયર, બેંક અને ટેક્સના Ledgers GSTIN સાથે બનાવો, અને Cost Centres થી બ્રાન્ચ/પ્રોજેક્ટ ટ્રેક કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Open Ledgers', caption: 'Go to Ledgers and click "+ Create Ledger" to add a party or bank account.' },
          hi: { stepBadge: 'स्टेप 1/4: Ledgers खोलें', caption: 'Ledgers में जाकर "+ Create Ledger" पर क्लिक करें।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Ledgers ખોલો', caption: 'Ledgers માં જઈ "+ Create Ledger" પર ક્લિક કરો.' }
        }
      },
      {
        at: 0.28,
        copy: {
          en: { stepBadge: 'Step 2/4: Group & GSTIN', caption: 'Enter Name (Ramesh Traders), pick Group (Sundry Debtors), and add GSTIN & Opening Balance.' },
          hi: { stepBadge: 'स्टेप 2/4: Group और GSTIN', caption: 'नाम, Group (Sundry Debtors), GSTIN और Opening Balance भरें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Group અને GSTIN', caption: 'નામ, Group (Sundry Debtors), GSTIN અને Opening Balance ભરો.' }
        }
      },
      {
        at: 0.62,
        copy: {
          en: { stepBadge: 'Step 3/4: Groups & Cost Centres', caption: 'Switch to Account Groups or Cost Centres to track department-wise profit & expenses.' },
          hi: { stepBadge: 'स्टेप 3/4: Groups व Cost Centres', caption: 'Account Groups और Cost Centres से ब्रांच/डिपार्टमेंट वाइज़ खर्च देखें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Groups અને Cost Centres', caption: 'Account Groups અને Cost Centres થી બ્રાન્ચ વાઈઝ ખર્ચ જુઓ.' }
        }
      },
      {
        at: 0.84,
        copy: {
          en: { stepBadge: 'Step 4/4: Masters Ready!', caption: 'Party, Bank & Tax Ledgers are saved and ready for voucher entry.' },
          hi: { stepBadge: 'स्टेप 4/4: Masters तैयार!', caption: 'सभी पार्टी, बैंक और टैक्स लेजर सेव हो गए!' },
          gu: { stepBadge: 'સ્ટેપ 4/4: Masters તૈયાર!', caption: 'બધા પાર્ટી, બેંક અને ટેક્સ લેજર સેવ થઈ ગયા!' }
        }
      }
    ]
  },
  {
    id: 'inventory',
    durationSec: 17,
    icon: Package,
    title: {
      en: '5. Inventory, Godowns & Batches',
      hi: '5. Inventory, Godown व Batch',
      gu: '5. Inventory, Godown અને Batch'
    },
    subtitle: {
      en: 'Units, Stock Groups, Mfg & Expiry',
      hi: 'Unit, Stock Group, Mfg और Expiry डेट',
      gu: 'Unit, Stock Group, Mfg અને Expiry તારીખ'
    },
    narration: {
      en: 'Manage Units, Stock Groups, and multiple Godowns. Click Add Stock Item to enter product name, HSN, GST rate, Batch Number, Manufacturing Date, Expiry Date, Godown, and Opening Stock.',
      hi: 'Units, Stock Groups और कई Godowns मैनेज करें। Add Stock Item दबाकर आइटम का नाम, HSN, GST%, Batch No., Mfg Date, Expiry Date और Opening Stock भरकर सेव करें।',
      gu: 'Units, Stock Groups અને Godowns મેનેજ કરો. Add Stock Item દબાવી આઇટમનું નામ, HSN, GST%, Batch No., Mfg Date, Expiry Date અને Opening Stock ભરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Add Stock Item', caption: 'Open Inventory (with Units, Stock Groups & Godowns) and click "Add Stock Item".' },
          hi: { stepBadge: 'स्टेप 1/4: Add Stock Item', caption: 'Inventory खोलें और नया प्रोडक्ट जोड़ने के लिए "Add Stock Item" दबाएं।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Add Stock Item', caption: 'Inventory ખોલો અને નવી પ્રોડક્ટ માટે "Add Stock Item" દબાવો.' }
        }
      },
      {
        at: 0.25,
        copy: {
          en: { stepBadge: 'Step 2/4: Item, HSN & GST', caption: 'Enter Name (Crocin Advance), Unit (Strip), HSN, and GST Rate (12%).' },
          hi: { stepBadge: 'स्टेप 2/4: नाम, HSN व GST%', caption: 'Item Name (Crocin Advance), Unit (Strip), HSN और GST 12% भरें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: નામ, HSN અને GST%', caption: 'Item Name, Unit, HSN અને GST 12% ભરો.' }
        }
      },
      {
        at: 0.55,
        copy: {
          en: { stepBadge: 'Step 3/4: Batch, Mfg & Expiry', caption: 'Add Batch CR-101, Mfg Date, Expiry Date, Godown, and Opening Qty 500.' },
          hi: { stepBadge: 'स्टेप 3/4: Batch, Mfg व Expiry', caption: 'Batch CR-101, Mfg Date, Expiry Date, Godown और Qty 500 डालें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Batch, Mfg અને Expiry', caption: 'Batch CR-101, Mfg Date, Expiry Date, Godown અને Qty 500 નાખો.' }
        }
      },
      {
        at: 0.8,
        copy: {
          en: { stepBadge: 'Step 4/4: Live Stock Updated', caption: 'Saved! Track Opening, Inward, Outward, Closing Stock & Expiry live.' },
          hi: { stepBadge: 'स्टेप 4/4: स्टॉक अपडेट!', caption: 'Opening, Inward, Outward, Closing Stock व Expiry लाइव ट्रैक करें।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: સ્ટોક અપડેટ!', caption: 'Opening, Inward, Outward, Closing Stock અને Expiry લાઇવ જુઓ.' }
        }
      }
    ]
  },
  {
    id: 'voucher-entry',
    durationSec: 18,
    icon: FilePlus2,
    title: {
      en: '6. Voucher Entry & GST Billing',
      hi: '6. Voucher Entry व GST Billing',
      gu: '6. Voucher Entry અને GST બિલિંગ'
    },
    subtitle: {
      en: 'Sales, Purchase, Receipt, Payment, Journal',
      hi: 'Sales, Purchase, Receipt, Payment, Journal',
      gu: 'Sales, Purchase, Receipt, Payment, Journal'
    },
    narration: {
      en: 'Open Vouchers and pick any type: Sales, Purchase, Receipt, Payment, Contra, Journal, Credit or Debit Note. Select Party and Stock Item with batch, let GST auto-calculate, and click Save Voucher or press Ctrl+A.',
      hi: 'Vouchers में Sales, Purchase, Receipt, Payment, Contra, Journal या Debit/Credit Note चुनें। Party और आइटम डालें — Batch और GST अपने आप जुड़ते हैं। फिर Save Voucher (Ctrl+A) दबाएं।',
      gu: 'Vouchers માં Sales, Purchase, Receipt, Payment, Contra કે Journal પસંદ કરો. Party અને આઇટમ નાખો — GST આપોઆપ ગણાય છે. પછી Save Voucher (Ctrl+A) દબાવો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Pick Voucher Type', caption: 'Switch with 1 click: F8 Sales, F9 Purchase, F6 Receipt, F5 Payment, F4 Contra, F7 Journal.' },
          hi: { stepBadge: 'स्टेप 1/4: Voucher Type चुनें', caption: 'ऊपर से चुनें: F8 Sales, F9 Purchase, F6 Receipt, F5 Payment, F4 Contra, F7 Journal।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Voucher Type પસંદ કરો', caption: 'ઉપરથી પસંદ કરો: F8 Sales, F9 Purchase, F6 Receipt, F5 Payment, F4 Contra.' }
        }
      },
      {
        at: 0.25,
        copy: {
          en: { stepBadge: 'Step 2/4: Select Party & Date', caption: 'Choose Party Ledger (Ramesh Traders) and Voucher Date.' },
          hi: { stepBadge: 'स्टेप 2/4: पार्टी और तारीख', caption: 'Party Ledger (Ramesh Traders) और Voucher Date चुनें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: પાર્ટી અને તારીખ', caption: 'Party Ledger અને Voucher Date પસંદ કરો.' }
        }
      },
      {
        at: 0.5,
        copy: {
          en: { stepBadge: 'Step 3/4: Item, Batch & Auto GST', caption: 'Enter Qty 50 & Rate ₹120 — Batch details, CGST/SGST and Total auto-calculate.' },
          hi: { stepBadge: 'स्टेप 3/4: आइटम, बैच व GST', caption: 'Qty 50 और Rate ₹120 डालें — Batch, CGST/SGST और Total अपने आप निकलते हैं।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: આઇટમ, બેચ અને GST', caption: 'Qty 50 અને Rate ₹120 નાખો — Batch, CGST/SGST આપોઆપ ગણાય છે.' }
        }
      },
      {
        at: 0.78,
        copy: {
          en: { stepBadge: 'Step 4/4: Saved & Ready to Print', caption: 'Click "Save Voucher (Ctrl+A)" — Invoice S-001 updates Stock, GST & P&L!' },
          hi: { stepBadge: 'स्टेप 4/4: बिल सेव!', caption: '"Save Voucher (Ctrl+A)" दबाते ही बिल, स्टॉक, GST और P&L अपडेट!' },
          gu: { stepBadge: 'સ્ટેપ 4/4: બિલ સેવ!', caption: '"Save Voucher (Ctrl+A)" દબાવતા બિલ, સ્ટોક, GST અને P&L અપડેટ!' }
        }
      }
    ]
  },
  {
    id: 'order-processing',
    durationSec: 16,
    icon: GitBranch,
    title: {
      en: '7. Order Processing Cycle',
      hi: '7. Order Processing Cycle',
      gu: '7. Order Processing સાયકલ'
    },
    subtitle: {
      en: 'PO -> Receipt Note -> Purchase -> Payment',
      hi: 'PO -> Receipt Note -> Purchase -> Payment',
      gu: 'PO -> Receipt Note -> Purchase -> Payment'
    },
    narration: {
      en: 'Run complete Purchase Order and Sales Order chains without double-counting stock. Link Purchase Order to Receipt Note for stock-in, convert to Purchase Bill for accounting and GST, and settle with Payment.',
      hi: 'पूरा Purchase और Sales Order Cycle चलाएं बिना स्टॉक डबल काउंट हुए। Purchase Order से Receipt Note (स्टॉक इन), फिर Purchase Bill (अकाउंटिंग व GST) और Payment लिंक करें।',
      gu: 'સ્ટોક ડબલ ગણાયા વગર સંપૂર્ણ Purchase અને Sales Order સાયકલ ચલાવો — Order થી Receipt Note, Bill અને Payment લિંક કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Purchase Order (PO-1)', caption: 'Create PO-1 for 120 Pair — no stock or accounting hit yet.' },
          hi: { stepBadge: 'स्टेप 1/4: Purchase Order (PO-1)', caption: '120 Pair का PO-1 बनाएं — अभी स्टॉक या P&L नहीं बदलता।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Purchase Order (PO-1)', caption: '120 Pair નો PO-1 બનાવો — હજુ સ્ટોક કે P&L બદલાતું નથી.' }
        }
      },
      {
        at: 0.28,
        copy: {
          en: { stepBadge: 'Step 2/4: Receipt Note (RN-1)', caption: 'Record RN-1 for 80 Pair received — Stock increases once!' },
          hi: { stepBadge: 'स्टेप 2/4: Receipt Note (RN-1)', caption: '80 Pair का Receipt Note (RN-1) बनाएं — स्टॉक यहाँ 1 बार बढ़ता है।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Receipt Note (RN-1)', caption: '80 Pair નો RN-1 બનાવો — સ્ટોક અહીં 1 વાર વધે છે.' }
        }
      },
      {
        at: 0.56,
        copy: {
          en: { stepBadge: 'Step 3/4: Purchase Bill (PUR-1)', caption: 'Convert RN-1 to Purchase Bill — GST & Party balance post without duplicating stock.' },
          hi: { stepBadge: 'स्टेप 3/4: Purchase Bill (PUR-1)', caption: 'RN-1 से Purchase Bill बनाएं — GST व P&L पोस्ट होता है, स्टॉक डबल नहीं होता।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Purchase Bill (PUR-1)', caption: 'RN-1 માંથી Bill બનાવો — GST અને P&L અપડેટ થાય છે.' }
        }
      },
      {
        at: 0.8,
        copy: {
          en: { stepBadge: 'Step 4/4: Payment (PAY-1)', caption: 'Record Payment against Bill — pending order & payable balance update automatically!' },
          hi: { stepBadge: 'स्टेप 4/4: Payment (PAY-1)', caption: 'बिल के सामने Payment रिकॉर्ड करें — बकाया बैलेंस अपने आप कम होता है।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: Payment (PAY-1)', caption: 'બિલ સામે Payment કરો — બાકી રકમ આપોઆપ અપડેટ થાય છે.' }
        }
      }
    ]
  },
  {
    id: 'budgets-scenarios',
    durationSec: 15,
    icon: Scale,
    title: {
      en: '8. Budgets & Scenarios',
      hi: '8. Budgets aur Scenarios',
      gu: '8. Budgets અને Scenarios'
    },
    subtitle: {
      en: 'Variance Alerts & What-If Projections',
      hi: 'Variance अलर्ट व What-If प्रॉफ़िट अनुमान',
      gu: 'Variance એલર્ટ અને What-If નફાનો અંદાજ'
    },
    narration: {
      en: 'Open Budgets and Scenarios to set Group, Ledger, or Cost Centre budgets and monitor Over or Under Budget variance live. Create Scenarios to include Optional vouchers and Pending Orders for What-If profit projections.',
      hi: 'Budgets & Scenarios में Group, Ledger या Cost Centre का बजट तय करें और Over/Under खर्च लाइव देखें। Scenarios में Pending Orders व Optional एंट्री जोड़कर भविष्य का नफ़ा जानें।',
      gu: 'Budgets & Scenarios માં બજેટ સેટ કરી Over/Under ખર્ચ લાઇવ જુઓ. Scenarios વડે Pending Orders ઉમેરી ભવિષ્યના નફાનો અંદાજ મેળવો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/3: Set Budgets', caption: 'Click "+ Create Budget" to set limits on Indirect Expenses, Salary, or Cost Centres.' },
          hi: { stepBadge: 'स्टेप 1/3: बजट सेट करें', caption: '"+ Create Budget" से खर्च के ग्रुप या लेजर पर लिमिट तय करें।' },
          gu: { stepBadge: 'સ્ટેપ 1/3: બજેટ સેટ કરો', caption: '"+ Create Budget" થી ખર્ચ પર લિમિટ નક્કી કરો.' }
        }
      },
      {
        at: 0.42,
        copy: {
          en: { stepBadge: 'Step 2/3: Variance Tracking', caption: 'Track actual vs budget live — overspent heads highlight automatically in red.' },
          hi: { stepBadge: 'स्टेप 2/3: Variance देखें', caption: 'Actual बनाम Budget लाइव देखें — ज़्यादा खर्च लाल रंग में दिखता है।' },
          gu: { stepBadge: 'સ્ટેપ 2/3: Variance જુઓ', caption: 'Actual વિરુદ્ધ Budget લાઇવ જુઓ — વધારાનો ખર્ચ લાલ દેખાય છે.' }
        }
      },
      {
        at: 0.72,
        copy: {
          en: { stepBadge: 'Step 3/3: Scenario Projection', caption: 'Switch to Scenarios and include Pending Sales Orders to view Projected Profit.' },
          hi: { stepBadge: 'स्टेप 3/3: Scenario प्रोजेक्शन', caption: 'Scenarios में Pending Sales Orders जोड़कर Projected Profit तुरंत देखें।' },
          gu: { stepBadge: 'સ્ટેપ 3/3: Scenario પ્રોજેક્શન', caption: 'Scenarios માં Pending Orders ઉમેરી Projected Profit જુઓ.' }
        }
      }
    ]
  },
  {
    id: 'reports',
    durationSec: 17,
    icon: BarChart3,
    title: {
      en: '9. All Reports & Exports',
      hi: '9. All Reports व Export',
      gu: '9. બધા Reports અને Export'
    },
    subtitle: {
      en: 'Day Book, P&L, BS, TB, GST & Ratios',
      hi: 'Day Book, P&L, BS, TB, GST व Ratios',
      gu: 'Day Book, P&L, BS, TB, GST અને Ratios'
    },
    narration: {
      en: 'Open Reports to inspect all live statements: Day Book, Ledger Book, Profit and Loss, Balance Sheet, Trial Balance, Stock Summary, GST Summary, Outstanding, Cash Flow, and Ratio Analysis. Export to Excel or print PDF anytime.',
      hi: 'Reports में Day Book, Ledger, Profit & Loss, Balance Sheet, Trial Balance, Stock, GST, Outstanding, Cash Flow और Ratio Analysis एक क्लिक में देखें और Excel/PDF Export करें।',
      gu: 'Reports માં Day Book, Ledger, Profit & Loss, Balance Sheet, Trial Balance, GST, Cash Flow અને Ratio Analysis જુઓ તથા Excel/PDF Export કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Day Book', caption: 'Every saved voucher appears instantly in Day Book with date and amount.' },
          hi: { stepBadge: 'स्टेप 1/4: Day Book', caption: 'सेव हुई हर एंट्री तुरंत Day Book में तारीख और रकम के साथ दिखती है।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Day Book', caption: 'સેવ થયેલી દરેક એન્ટ્રી તરત Day Book માં દેખાય છે.' }
        }
      },
      {
        at: 0.28,
        copy: {
          en: { stepBadge: 'Step 2/4: Profit & Loss', caption: 'Click "Profit & Loss" to inspect Sales, Purchases, Gross Profit & Net Profit.' },
          hi: { stepBadge: 'स्टेप 2/4: Profit & Loss', caption: '"Profit & Loss" में Sales, Purchase, Gross व Net Profit देखें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Profit & Loss', caption: '"Profit & Loss" માં Sales, Purchase અને Net Profit જુઓ.' }
        }
      },
      {
        at: 0.56,
        copy: {
          en: { stepBadge: 'Step 3/4: BS, TB, GST & Ratios', caption: 'Switch tabs for Balance Sheet, Trial Balance, GST Payable, Cash Flow & Ratios.' },
          hi: { stepBadge: 'स्टेप 3/4: BS, TB, GST व Ratios', caption: 'Balance Sheet, Trial Balance, GST, Cash Flow व Ratio Analysis देखें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: BS, TB, GST અને Ratios', caption: 'Balance Sheet, Trial Balance, GST અને Ratio Analysis તપાસો.' }
        }
      },
      {
        at: 0.82,
        copy: {
          en: { stepBadge: 'Step 4/4: Export Excel / PDF', caption: 'Click Export Excel or Print PDF to download or share reports on WhatsApp.' },
          hi: { stepBadge: 'स्टेप 4/4: Export Excel / PDF', caption: 'एक क्लिक में Excel डाउनलोड करें, PDF प्रिंट करें या शेयर करें।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: Export Excel / PDF', caption: 'એક ક્લિકમાં Excel ડાઉનલોડ કરો કે PDF પ્રિન્ટ/શેર કરો.' }
        }
      }
    ]
  },
  {
    id: 'brs',
    durationSec: 18,
    icon: Landmark,
    title: {
      en: '10. Bank Reconciliation (BRS)',
      hi: '10. BRS (Bank Reconciliation)',
      gu: '10. BRS (Bank Reconciliation)'
    },
    subtitle: {
      en: 'Statement Import & Clear Dates',
      hi: 'स्टेटमेंट स्कैन व Clear Date से मिलान',
      gu: 'સ્ટેટમેન્ટ સ્કેન અને Clear Date થી મેળ'
    },
    narration: {
      en: 'Open the Bank reconciliation tab inside Reports. Select your Bank Ledger like HDFC Bank, optionally click Scan or Import Statement, then enter the Bank Clearing Date or click Clear Today on matched entries until Balance as per Bank matches your books.',
      hi: 'Reports में Bank reconciliation टैब खोलें। Bank Ledger (HDFC Bank) चुनें, चाहें तो Scan/Import Statement करें, फिर हर मैच एंट्री पर Bank Clearing Date या "Clear Today" दबाकर बैलेंस मिलाएं।',
      gu: 'Reports માં Bank reconciliation ટેબ ખોલો. Bank Ledger (HDFC Bank) પસંદ કરો, સ્ટેટમેન્ટ ઇમ્પોર્ટ કરો, અને "Clear Today" દબાવી બેલેન્સ મેચ કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/4: Select Bank Ledger', caption: 'Open Reports -> Bank reconciliation and pick HDFC Bank A/c.' },
          hi: { stepBadge: 'स्टेप 1/4: Bank Ledger चुनें', caption: 'Reports -> Bank reconciliation में HDFC Bank A/c चुनें।' },
          gu: { stepBadge: 'સ્ટેપ 1/4: Bank Ledger પસંદ કરો', caption: 'Reports -> Bank reconciliation માં HDFC Bank A/c પસંદ કરો.' }
        }
      },
      {
        at: 0.28,
        copy: {
          en: { stepBadge: 'Step 2/4: Check Uncleared', caption: 'Compare Books Balance vs Uncleared Deposits & Withdrawals (or Import Statement).' },
          hi: { stepBadge: 'स्टेप 2/4: Uncleared देखें', caption: 'Book Balance के सामने Uncleared Deposits व Withdrawals देखें।' },
          gu: { stepBadge: 'સ્ટેપ 2/4: Uncleared જુઓ', caption: 'Book Balance સામે Uncleared Deposits અને Withdrawals જુઓ.' }
        }
      },
      {
        at: 0.52,
        copy: {
          en: { stepBadge: 'Step 3/4: Clear Today', caption: 'Click "Clear Today" or enter the Bank Clearing Date on each cleared row.' },
          hi: { stepBadge: 'स्टेप 3/4: Clear Today दबाएं', caption: 'हर मैच हुई एंट्री पर Bank Clearing Date या "Clear Today" क्लिक करें।' },
          gu: { stepBadge: 'સ્ટેપ 3/4: Clear Today દબાવો', caption: 'દરેક મેચ થયેલી એન્ટ્રી પર "Clear Today" ક્લિક કરો.' }
        }
      },
      {
        at: 0.8,
        copy: {
          en: { stepBadge: 'Step 4/4: Reconciled!', caption: 'Uncleared is ₹0! Balance as per Bank matches Balance as per Books.' },
          hi: { stepBadge: 'स्टेप 4/4: BRS पूरा!', caption: 'Uncleared ₹0! अब Bank Balance और Books Balance बिल्कुल बराबर हैं।' },
          gu: { stepBadge: 'સ્ટેપ 4/4: BRS પૂર્ણ!', caption: 'Uncleared ₹0! હવે Bank Balance અને Books Balance મેચ થઈ ગયા.' }
        }
      }
    ]
  },
  {
    id: 'payroll-settings-ai',
    durationSec: 18,
    icon: Sparkles,
    title: {
      en: '11. Payroll, Settings & AI Assistant',
      hi: '11. Payroll, Settings व AI Assistant',
      gu: '11. Payroll, Settings અને AI Assistant'
    },
    subtitle: {
      en: 'Salaries, Features, Theme & Automation',
      hi: 'सैलरी, सेटिंग्स, भाषा और AI ऑटोमेशन',
      gu: 'પગાર, સેટિંગ્સ, ભાષા અને AI ઓટોમેશન'
    },
    narration: {
      en: 'Finally, enable Payroll for employee attendance and salary vouchers, customize GST, Batches, Themes and Language inside Settings, and press Alt+A to open the Smart AI Assistant to create companies, budgets, scenarios, items, or full bill chains from text, voice, or screenshots.',
      hi: 'आख़िर में Payroll से स्टाफ और सैलरी वाउचर संभालें, Settings में GST/Batch/Language/Theme बदलें, और Alt+A दबाकर Smart AI Assistant से बोलकर या बिल फोटो भेजकर पूरा काम ऑटोमेट करें।',
      gu: 'છેલ્લે Payroll થી સ્ટાફ અને પગાર મેનેજ કરો, Settings માં GST/Batch/ભાષા/થીમ બદલો, અને Alt+A થી Smart AI Assistant વડે બધું ઓટોમેટ કરો.'
    },
    steps: [
      {
        at: 0,
        copy: {
          en: { stepBadge: 'Step 1/3: Payroll', caption: 'Manage employees, pay heads, attendance & generate salary vouchers.' },
          hi: { stepBadge: 'स्टेप 1/3: Payroll', caption: 'कर्मचारी जोड़ें, सैलरी स्ट्रक्चर बनाएं और Salary Voucher जनरेट करें।' },
          gu: { stepBadge: 'સ્ટેપ 1/3: Payroll', caption: 'કર્મચારી ઉમેરો અને Salary Voucher જનરેટ કરો.' }
        }
      },
      {
        at: 0.34,
        copy: {
          en: { stepBadge: 'Step 2/3: Settings & Features', caption: 'Toggle GST, Batches, Godowns, Budgets, Payroll, Dark Theme, and EN/HI/GU language.' },
          hi: { stepBadge: 'स्टेप 2/3: Settings व Features', caption: 'GST, Batch, Godown, Budgets, Payroll, Theme और भाषा कभी भी बदलें।' },
          gu: { stepBadge: 'સ્ટેપ 2/3: Settings અને Features', caption: 'GST, Batch, Godown, Budgets, Payroll અને ભાષા ક્યારેય પણ બદલો.' }
        }
      },
      {
        at: 0.66,
        copy: {
          en: { stepBadge: 'Step 3/3: AI Assistant (Alt+A)', caption: 'Type, speak, or attach a bill sheet — AI creates companies, budgets, scenarios & vouchers automatically!' },
          hi: { stepBadge: 'स्टेप 3/3: AI Assistant (Alt+A)', caption: 'लिखें, बोलें या बिल फोटो भेजें — AI अपने आप कंपनी, बजट, सिनाॅरियो और एंट्री बना देगा!' },
          gu: { stepBadge: 'સ્ટેપ 3/3: AI Assistant (Alt+A)', caption: 'લખો, બોલો કે ફોટો મોકલો — AI આપોઆપ કંપની, બજેટ અને વાઉચર બનાવી દેશે!' }
        }
      }
    ]
  }
];

export const TOTAL_DURATION = DEMO_SCENES.reduce((sum, s) => sum + s.durationSec, 0);

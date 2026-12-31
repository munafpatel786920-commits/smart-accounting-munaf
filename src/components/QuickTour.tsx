import React, { useEffect, useMemo, useState, useCallback, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Compass,
  Building2,
  Search,
  BookOpen,
  Package,
  FileText,
  Scale,
  BarChart3,
  Bot,
  Keyboard,
  List,
  CheckCircle2,
  ExternalLink
} from 'lucide-react';

interface TourText {
  category: string;
  title: string;
  description: string;
  tips: string[];
  actionLabel?: string;
}

interface TourStep {
  id: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  target?: string; // CSS selector matching [data-tour="..."]
  route?: string; // Navigate to this route when entering step
  mode?: 'center' | 'spotlight';
  action?: 'open-ai' | 'open-goto' | 'open-calc' | 'open-shortcuts' | 'open-quick-entry';
  copy: {
    en: TourText;
    hi: TourText;
    gu: TourText;
  };
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'welcome',
    icon: Compass,
    route: '/gateway',
    mode: 'center',
    copy: {
      en: {
        category: 'Overview',
        title: 'Welcome to Smart Accounting',
        description:
          'This quick interactive tour shows you how to set up your company, record daily vouchers, manage stock and batches, generate GST & financial reports, and automate everything with the AI Assistant.',
        tips: [
          'Setup: Create Company, Ledgers, Account Groups, Stock Items & Godowns',
          'Daily Work: Sales, Purchase, Orders, Receipt/Delivery Notes, Payment & Receipt',
          'Insights: Day Book, P&L, Balance Sheet, GST Reports, Banking (BRS), Budgets & Scenarios',
          'Automation: Speak, type, or upload bill screenshots in the AI Assistant'
        ]
      },
      hi: {
        category: 'परिचय',
        title: 'Smart Accounting में आपका स्वागत है',
        description:
          'यह Quick Tour आपको बताएगा कि कंपनी कैसे बनाएं, रोज़ की एंट्री (Vouchers) कैसे करें, स्टॉक व बैच कैसे संभालें, GST और Profit & Loss रिपोर्ट कैसे देखें, और AI Assistant से काम ऑटोमेटिक कैसे कराएं।',
        tips: [
          'सेटअप: कंपनी, लेजर, अकाउंट ग्रुप, स्टॉक आइटम और गोडाउन बनाएं',
          'रोज़ का काम: Sales, Purchase, Orders, Receipt/Delivery Note, Payment और Receipt',
          'रिपोर्ट्स: Day Book, P&L, Balance Sheet, GST, BRS, Budget और Scenario Projection',
          'ऑटोमेशन: AI Assistant में बोलकर, लिखकर या फोटो भेजकर एंट्री बनाएं'
        ]
      },
      gu: {
        category: 'પરિચય',
        title: 'Smart Accounting માં આપનું સ્વાગત છે',
        description:
          'આ Quick Tour તમને શીખવશે કે કંપની કેવી રીતે બનાવવી, રોજિંદા વાઉચર એન્ટ્રી કેવી રીતે કરવી, સ્ટોક અને બેચ કેવી રીતે મેનેજ કરવા, GST/P&L રિપોર્ટ કેવી રીતે જોવા અને AI Assistant થી ઓટોમેટિક કામ કેવી રીતે કરાવવું.',
        tips: [
          'સેટઅપ: કંપની, લેજર, ગ્રુપ, સ્ટોક આઇટમ અને ગોડાઉન બનાવો',
          'રોજનું કામ: Sales, Purchase, Orders, Receipt/Delivery Note, Payment અને Receipt',
          'રિપોર્ટ્સ: Day Book, P&L, Balance Sheet, GST, BRS, Budget અને Scenario Projection',
          'ઓટોમેશન: AI Assistant માં બોલીને, લખીને અથવા ફોટો મોકલીને એન્ટ્રી બનાવો'
        ]
      }
    }
  },
  {
    id: 'company',
    icon: Building2,
    target: '[data-tour="company-switcher"]',
    mode: 'spotlight',
    copy: {
      en: {
        category: 'Step 1 · Setup',
        title: 'Switch or Create Companies',
        description:
          'Use the Company Switcher in the top bar to switch between multiple businesses anytime, or click "Manage & Create Companies" to add a new company with GST/Tax, Financial Year, currency, and feature toggles.',
        tips: [
          'You can manage multiple companies under one login',
          'Enable or disable GST, Godowns, Batches, Cost Centres, Payroll & Budgets per company',
          'Tip: You can also tell the AI Assistant "create a new company"'
        ]
      },
      hi: {
        category: 'चरण 1 · सेटअप',
        title: 'कंपनी बदलें या नई कंपनी बनाएं',
        description:
          'ऊपर दिए Company Switcher से आप अलग-अलग बिजनेस के बीच तुरंत स्विच कर सकते हैं। "Manage & Create Companies" पर क्लिक करके नई कंपनी, Financial Year, GST नंबर और फीचर्स सेट करें।',
        tips: [
          'एक ही लॉगिन में कई कंपनियाँ मैनेज कर सकते हैं',
          'हर कंपनी के लिए GST, गोडाउन, बैच, कॉस्ट सेंटर, पेरोल और बजट चालू/बंद करें',
          'टिप: AI Assistant को "naya company create karo" बोलकर भी कंपनी बना सकते हैं'
        ]
      },
      gu: {
        category: 'પગલું 1 · સેટઅપ',
        title: 'કંપની બદલો અથવા નવી કંપની બનાવો',
        description:
          'ઉપરના Company Switcher થી તમે અલગ-અલગ બિઝનેસ વચ્ચે તરત સ્વિચ કરી શકો છો. "Manage & Create Companies" પર ક્લિક કરીને નવી કંપની, Financial Year, GST નંબર અને ફીચર્સ સેટ કરો.',
        tips: [
          'એક જ લોગિનમાં ઘણી કંપનીઓ મેનેજ કરી શકાય છે',
          'દરેક કંપની માટે GST, ગોડાઉન, બેચ, કોસ્ટ સેન્ટર અને બજેટ ચાલુ/બંધ કરો',
          'ટિપ: AI Assistant ને "naya company create karo" કહીને પણ કંપની બનાવી શકો છો'
        ]
      }
    }
  },
  {
    id: 'smart-desk',
    icon: List,
    target: '[data-tour="smart-desk-grid"]',
    route: '/gateway',
    mode: 'spotlight',
    copy: {
      en: {
        category: 'Step 2 · Smart Desk',
        title: 'Classic 3-Column Smart Desk Gateway',
        description:
          'Smart Desk organizes everything cleanly in full screen: Masters & Accounts (01), Transactions & Vouchers (02), Banking, Company & Utilities (03), and Statutory Reports (04) with live KPIs at the bottom.',
        tips: [
          'Use Arrow keys (↑ ↓ ← →) + Enter or press any underlined hotkey letter to jump directly',
          'Press / inside Smart Desk for instant command search across vouchers, ledgers, and reports',
          'Switch seamlessly between Smart Desk, Dashboard, and Company using the top-left bar'
        ]
      },
      hi: {
        category: 'चरण 2 · Smart Desk',
        title: 'क्लासिक 3-कॉलम Smart Desk मेनू',
        description:
          'Smart Desk में सब कुछ फुल स्क्रीन में एक साथ दिखता है: Masters (01), Transactions & Vouchers (02), Banking & Settings (03), और Reports (04) — नीचे लाइव समरी के साथ।',
        tips: [
          'Arrow keys (↑ ↓ ← →) + Enter या किसी भी अंडरलाइन अक्षर को दबाकर सीधे खोलें',
          'किसी भी वाउचर, लेजर या रिपोर्ट को खोजने के लिए / दबाएं',
          'ऊपर-बाएँ दिए बार से Smart Desk, Dashboard और Company के बीच तुरंत स्विच करें'
        ]
      },
      gu: {
        category: 'પગલું 2 · Smart Desk',
        title: 'ક્લાસિક 3-કોલમ Smart Desk મેનૂ',
        description:
          'Smart Desk માં બધું જ ફુલ સ્ક્રીનમાં ઉપલબ્ધ છે: Masters (01), Transactions & Vouchers (02), Banking & Settings (03), અને Reports (04) નીચે લાઇવ સારાંશ સાથે.',
        tips: [
          'Arrow keys (↑ ↓ ← →) + Enter અથવા અંડરલાઇન અક્ષર દબાવી સીધું ખોલો',
          'કોઈપણ વાઉચર, લેજર કે રિપોર્ટ શોધવા માટે / દબાવો',
          'ઉપર-ડાબી બાજુથી Smart Desk, Dashboard અને Company વચ્ચે સરળતાથી સ્વિચ કરો'
        ]
      }
    }
  },
  {
    id: 'goto',
    icon: Search,
    target: '[data-tour="goto-search"]',
    mode: 'spotlight',
    action: 'open-goto',
    copy: {
      en: {
        category: 'Step 3 · Navigation',
        title: 'Universal Search (Go To)',
        description:
          'Press Ctrl+K (or Alt+Q / Alt+G) anytime to search pages, parties, stock items, and reports in one box—just like Tally Go To.',
        tips: [
          'Instant keyboard navigation for fast accountants',
          'Type "PL", "GST", a customer name, or a stock item name'
        ],
        actionLabel: 'Open Go To Search'
      },
      hi: {
        category: 'चरण 3 · नेविगेशन',
        title: 'यूनिवर्सल सर्च (Go To)',
        description:
          'कभी भी Ctrl+K (या Alt+Q / Alt+G) दबाकर किसी भी पेज, पार्टी, स्टॉक आइटम या रिपोर्ट को एक ही सर्च बॉक्स से तुरंत खोलें।',
        tips: [
          'कीबोर्ड से तेज़ काम करने के लिए सबसे आसान तरीका',
          'जैसे "PL", "GST", किसी ग्राहक का नाम या आइटम टाइप करें'
        ],
        actionLabel: 'Go To सर्च खोलें'
      },
      gu: {
        category: 'પગલું 3 · નેવિગેશન',
        title: 'યુનિવર્સલ સર્ચ (Go To)',
        description:
          'ગમે ત્યારે Ctrl+K (અથવા Alt+Q / Alt+G) દબાવીને કોઈપણ પેજ, પાર્ટી, સ્ટોક આઇટમ કે રિપોર્ટ તરત જ શોધીને ખોલો.',
        tips: [
          'કીબોર્ડથી ઝડપી કામ કરવા માટે શ્રેષ્ઠ રીત',
          '"PL", "GST", ગ્રાહકનું નામ અથવા આઇટમનું નામ ટાઇપ કરો'
        ],
        actionLabel: 'Go To સર્ચ ખોલો'
      }
    }
  },
  {
    id: 'keyboard-power',
    icon: Keyboard,
    route: '/gateway',
    mode: 'center',
    action: 'open-shortcuts',
    copy: {
      en: {
        category: 'Step 4 · Function Keys',
        title: 'Direct Keyboard Shortcuts Anywhere',
        description:
          'Every accounting action works directly from the keyboard without extra toolbars cluttering your screen: F2 Date, F4–F10 Vouchers, Ctrl+B Bank Reconciliation, F11/F12 Settings, Alt+K Calculator, and Esc Back.',
        tips: [
          'Press F8 for Sales, F9 for Purchase, F5 Payment, F6 Receipt, F7 Journal',
          'Press Esc from any screen to jump back cleanly to Smart Desk'
        ],
        actionLabel: 'View All Shortcuts'
      },
      hi: {
        category: 'चरण 4 · शॉर्टकट कीज़',
        title: 'हर स्क्रीन पर डायरेक्ट कीबोर्ड शॉर्टकट',
        description:
          'बिना किसी अतिरिक्त साइडबार के हर काम सीधे कीबोर्ड से करें: F2 Date, F4–F10 Vouchers, Ctrl+B BRS, F11/F12 Settings, Alt+K Calculator, और Esc से वापस Smart Desk।',
        tips: [
          'Sales के लिए F8, Purchase के लिए F9, Payment F5, Receipt F6, Journal F7 दबाएं',
          'किसी भी स्क्रीन से वापस Smart Desk पर आने के लिए Esc दबाएं'
        ],
        actionLabel: 'सभी शॉर्टकट देखें'
      },
      gu: {
        category: 'પગલું 4 · શોર્ટકટ કીઝ',
        title: 'દરેક સ્ક્રીન પર ડાયરેક્ટ કીબોર્ડ શોર્ટકટ',
        description:
          'વધારાના સાઇડબાર વગર બધું સીધું કીબોર્ડથી કરો: F2 Date, F4–F10 Vouchers, Ctrl+B BRS, F11/F12 Settings, Alt+K Calculator, અને Esc થી પાછા Smart Desk.',
        tips: [
          'Sales માટે F8, Purchase માટે F9, Payment F5, Receipt F6, Journal F7 દબાવો',
          'કોઈપણ સ્ક્રીન પરથી પાછા Smart Desk પર આવવા Esc દબાવો'
        ],
        actionLabel: 'બધા શોર્ટકટ જુઓ'
      }
    }
  },
  {
    id: 'masters',
    icon: BookOpen,
    route: '/ledgers',
    mode: 'center',
    copy: {
      en: {
        category: 'Step 5 · Masters',
        title: 'Ledgers, Groups & Cost Centres',
        description:
          'Create customer accounts (Sundry Debtors), supplier accounts (Sundry Creditors), Bank accounts, and Expense/Income ledgers with opening balances and GSTIN. You can also scan a GST Certificate or Visiting Card directly.',
        tips: [
          'Use Account Groups for custom hierarchy under Balance Sheet / P&L',
          'Use Cost Centres to split Salary, Rent or Expenses by branch/department',
          'Excel import/export makes bulk setup fast'
        ]
      },
      hi: {
        category: 'चरण 5 · मास्टर्स',
        title: 'लेजर, ग्रुप और कॉस्ट सेंटर',
        description:
          'ग्राहक (Sundry Debtors), सप्लायर (Sundry Creditors), बैंक अकाउंट और खर्च/आय के लेजर यहाँ ओपनिंग बैलेंस व GSTIN के साथ बनाएं। विजिटिंग कार्ड या GST सर्टिफिकेट स्कैन करके भी पार्टी जोड़ सकते हैं।',
        tips: [
          'Account Groups से अपने हिसाब से ग्रुप सेट करें',
          'Cost Centres से Salary, Rent जैसे खर्च ब्रांच या डिपार्टमेंट के हिसाब से बांटें',
          'एक साथ बहुत से लेजर के लिए Excel Import उपयोग करें'
        ]
      },
      gu: {
        category: 'પગલું 5 · માસ્ટર્સ',
        title: 'લેજર, ગ્રુપ અને કોસ્ટ સેન્ટર',
        description:
          'ગ્રાહકો (Sundry Debtors), સપ્લાયર્સ (Sundry Creditors), બેંક અને ખર્ચ/આવકના લેજર ઓપનિંગ બેલેન્સ અને GSTIN સાથે અહીં બનાવો. GST સર્ટિફિકેટ કે વિઝિટિંગ કાર્ડ સ્કેન કરીને પણ પાર્ટી ઉમેરી શકાય છે.',
        tips: [
          'Account Groups થી કસ્ટમ ગ્રુપ બનાવો',
          'Cost Centres થી ખર્ચ બ્રાન્ચ કે ડિપાર્ટમેન્ટ મુજબ વહેંચો',
          'બલ્ક ડેટા માટે Excel Import વાપરો'
        ]
      }
    }
  },
  {
    id: 'inventory',
    icon: Package,
    route: '/inventory',
    mode: 'center',
    copy: {
      en: {
        category: 'Step 6 · Stock',
        title: 'Stock Items, Batches & Godowns',
        description:
          'Manage products with Units, HSN codes, GST rates, Purchase/Sales prices, and Opening Stock. Track Batch Numbers with Manufacturing & Expiry dates and manage multiple Godowns/Warehouses.',
        tips: [
          'Use Godowns to track stock by warehouse & transfer via Stock Journal',
          'Add Opening Batches with Mfg & Expiry dates for batch-wise billing',
          'Use the Inventory Scanner to import stock sheets from a photo or PDF'
        ]
      },
      hi: {
        category: 'चरण 6 · स्टॉक',
        title: 'स्टॉक आइटम, बैच और गोडाउन',
        description:
          'यहाँ यूनिट, HSN कोड, GST दर, खरीद/बिक्री रेट और ओपनिंग स्टॉक के साथ प्रोडक्ट जोड़ें। Batch No., Mfg Date और Expiry Date के साथ स्टॉक ट्रैक करें और अलग-अलग गोडाउन मैनेज करें।',
        tips: [
          'गोडाउन-से-गोडाउन स्टॉक भेजने के लिए Stock Journal इस्तेमाल करें',
          'बैच-वाइज़ बिलिंग के लिए Mfg व Expiry Date ज़रूर भरें',
          'प्राइस लिस्ट की फोटो या PDF से भी आइटम इम्पोर्ट कर सकते हैं'
        ]
      },
      gu: {
        category: 'પગલું 6 · સ્ટોક',
        title: 'સ્ટોક આઇટમ, બેચ અને ગોડાઉન',
        description:
          'યુનિટ, HSN કોડ, GST દર, ખરીદ/વેચાણ ભાવ અને ઓપનિંગ સ્ટોક સાથે પ્રોડક્ટ ઉમેરો. Batch No., Mfg Date અને Expiry Date ટ્રેક કરો અને અલગ-અલગ ગોડાઉન મેનેજ કરો.',
        tips: [
          'ગોડાઉન વચ્ચે સ્ટોક ટ્રાન્સફર કરવા Stock Journal વાપરો',
          'બેચ-વાઇઝ બિલિંગ માટે Mfg અને Expiry Date ઉમેરો',
          'પ્રાઇસ લિસ્ટના ફોટો કે PDF થી પણ આઇટમ ઇમ્પોર્ટ કરી શકાય'
        ]
      }
    }
  },
  {
    id: 'vouchers',
    icon: FileText,
    route: '/vouchers',
    mode: 'center',
    copy: {
      en: {
        category: 'Step 7 · Entries',
        title: 'Vouchers & Order Processing',
        description:
          'Record every business transaction in one place: Sales, Purchase, Payment, Receipt, Contra, Journal, Credit/Debit Notes, Stock Journal, and full PO/SO cycles with Receipt & Delivery Notes.',
        tips: [
          'Full Order Cycle: Purchase Order -> Receipt Note -> Purchase -> Payment',
          'Sales Cycle: Sales Order -> Delivery Note -> Sales -> Receipt',
          'Supports Multi-GST bills, Discounts, Batch details, Cost Centres & Invoice Print/PDF'
        ]
      },
      hi: {
        category: 'चरण 7 · एंट्री',
        title: 'वाउचर और ऑर्डर प्रोसेसिंग',
        description:
          'सभी बिजनेस एंट्री एक ही जगह करें: Sales, Purchase, Payment, Receipt, Contra, Journal, Credit/Debit Note, Stock Journal और पूरा Purchase/Sales Order Processing (Receipt Note व Delivery Note के साथ)।',
        tips: [
          'Purchase Cycle: PO -> Receipt Note -> Purchase -> Payment',
          'Sales Cycle: SO -> Delivery Note -> Sales -> Receipt',
          'Multi-GST, Discount, Batch/Mfg/Exp, Cost Centre और Invoice Print सपोर्टेड'
        ]
      },
      gu: {
        category: 'પગલું 7 · એન્ટ્રી',
        title: 'વાઉચર અને ઓર્ડર પ્રોસેસિંગ',
        description:
          'બધા વ્યવહારો એક જ જગ્યાએ નોંધો: Sales, Purchase, Payment, Receipt, Contra, Journal, Credit/Debit Note, Stock Journal અને સંપૂર્ણ Purchase/Sales Order Processing.',
        tips: [
          'Purchase Cycle: PO -> Receipt Note -> Purchase -> Payment',
          'Sales Cycle: SO -> Delivery Note -> Sales -> Receipt',
          'Multi-GST, Discount, Batch/Mfg/Exp, Cost Centre અને Invoice Print સપોર્ટ'
        ]
      }
    }
  },
  {
    id: 'budgets',
    icon: Scale,
    route: '/budgets',
    mode: 'center',
    copy: {
      en: {
        category: 'Step 8 · Planning',
        title: 'Budgets & Scenario Projections',
        description:
          'Set spending or income targets by Account Group, Ledger, or Cost Centre and track live variance (Over Budget / Under Budget). Use Scenarios to run What-If projections including Optional, Post-Dated, Memorandum, or Order vouchers.',
        tips: [
          'Compare Budget vs Actual instantly with utilization %',
          'Create Scenarios to preview future Profit & Loss with pending Orders',
          'Ask the AI Assistant to create a Budget or Scenario Projection directly'
        ]
      },
      hi: {
        category: 'चरण 8 · प्लानिंग',
        title: 'बजट और सिनाॅरियो प्रोजेक्शन',
        description:
          'Group, Ledger या Cost Centre के हिसाब से बजट सेट करें और लाइव Variance (Over/Under Budget) देखें। Scenarios से Optional, Post-Dated, Memorandum या Pending Orders को जोड़कर भविष्य का अनुमान (What-If Projection) देखें।',
        tips: [
          'Budget बनाम Actual खर्च तुरंत प्रतिशत (%) के साथ ट्रैक करें',
          'Scenario से बिना असली किताबें बदले भविष्य का P&L चेक करें',
          'AI Assistant को बोलकर सीधे Budget या Scenario बनवा सकते हैं'
        ]
      },
      gu: {
        category: 'પગલું 8 · પ્લાનિંગ',
        title: 'બજેટ અને સિનારિયો પ્રોજેક્શન',
        description:
          'Group, Ledger અથવા Cost Centre મુજબ બજેટ સેટ કરો અને લાઇવ Variance જુઓ. Scenarios વડે Optional, Post-Dated, Memorandum અથવા Orders ઉમેરીને What-If Projection જુઓ.',
        tips: [
          'Budget vs Actual નો તરત જ હિસાબ અને ટકાવારી જુઓ',
          'Scenario થી અસલી હિસાબ બદલ્યા વગર ભવિષ્યનો નફો તપાસો',
          'AI Assistant ને કહીને સીધું Budget કે Scenario બનાવી શકાય'
        ]
      }
    }
  },
  {
    id: 'reports',
    icon: BarChart3,
    route: '/reports',
    mode: 'center',
    copy: {
      en: {
        category: 'Step 9 · Reports',
        title: 'Live Financial, GST & Banking Reports',
        description:
          'Every voucher updates your Day Book, Trial Balance, Profit & Loss, Balance Sheet, Stock Summary, GST Reports, Outstanding Receivables/Payables, and Bank Reconciliation (BRS) in real time.',
        tips: [
          'Click any row to drill down into underlying vouchers',
          'Print, export to Excel/PDF, or share Ledger Statements on WhatsApp',
          'Use AI Insights for a plain-language summary of your numbers'
        ]
      },
      hi: {
        category: 'चरण 9 · रिपोर्ट्स',
        title: 'लाइव फाइनेंशियल, GST और BRS रिपोर्ट्स',
        description:
          'हर एंट्री के साथ Day Book, Trial Balance, Profit & Loss, Balance Sheet, Stock Summary, GST Reports, Outstanding (लेना/देना) और Bank Reconciliation (BRS) तुरंत अपडेट होते हैं।',
        tips: [
          'किसी भी लाइन पर क्लिक करके उसकी पूरी डिटेल देखें',
          'Print, Excel/PDF Export और WhatsApp स्टेटमेंट शेयर करें',
          'AI Insights बटन से अपने बिजनेस का सार समझें'
        ]
      },
      gu: {
        category: 'પગલું 9 · રિપોર્ટ્સ',
        title: 'લાઇવ ફાઇનાન્સિયલ, GST અને BRS રિપોર્ટ્સ',
        description:
          'દરેક એન્ટ્રી સાથે Day Book, Trial Balance, Profit & Loss, Balance Sheet, Stock Summary, GST Reports, Outstanding અને Bank Reconciliation (BRS) તરત અપડેટ થાય છે.',
        tips: [
          'કોઈપણ લાઇન પર ક્લિક કરીને પૂરી વિગત જુઓ',
          'Print, Excel/PDF એક્સપોર્ટ અને WhatsApp સ્ટેટમેન્ટ શેર કરો',
          'AI Insights બટનથી તમારા ધંધાનો સારાંશ મેળવો'
        ]
      }
    }
  },
  {
    id: 'ai-and-tools',
    icon: Bot,
    target: '[data-tour="ai-assistant"]',
    route: '/gateway',
    mode: 'spotlight',
    action: 'open-ai',
    copy: {
      en: {
        category: 'Step 10 · AI & Utilities',
        title: 'Smart AI Assistant & Power Tools',
        description:
          'Open the AI Assistant (Alt+A) to type, speak in any language, or attach bill/sheet screenshots—it automatically creates companies, budgets, scenarios, ledgers, items, batches, orders, and vouchers. Top bar utilities also give you Calculator (Alt+K), Shortcuts (Alt+H), Dark Mode, Language (EN/हिंदी/ગુજ), and Full Screen (Alt+F11).',
        tips: [
          'Try saying: "Check cash balance" or "Record salary 5000 cash payment"',
          'Attach a Purchase/Sales sheet to auto-create full Order Processing entries',
          'Switch between Smart Desk, Dashboard, and Company anytime from the top switcher'
        ],
        actionLabel: 'Open AI Assistant'
      },
      hi: {
        category: 'चरण 10 · AI और टूल्स',
        title: 'स्मार्ट AI Assistant और पावर टूल्स',
        description:
          'AI Assistant (Alt+A) खोलकर लिखें, बोलें या बिल/शीट की फोटो भेजें—यह कंपनी, बजट, सिनाॅरियो, लेजर, स्टॉक आइटम, बैच और पूरे वाउचर ऑटोमेटिक बना देता है। ऊपर से Calculator (Alt+K), Shortcuts (Alt+H), Dark Mode, भाषा (EN/हिंदी/ગુજ) और Full Screen (Alt+F11) भी इस्तेमाल करें।',
        tips: [
          'बोलकर देखें: "Cash balance check karo" या "Salary 5000 cash payment daalo"',
          'बिल या प्रैक्टिस शीट अटैच करके पूरा Order Processing ऑटोमेटिक बनवाएं',
          'ऊपर से Smart Desk, Dashboard और Company के बीच कभी भी स्विच करें'
        ],
        actionLabel: 'AI Assistant खोलें'
      },
      gu: {
        category: 'પગલું 10 · AI અને ટૂલ્સ',
        title: 'સ્માર્ટ AI Assistant અને પાવર ટૂલ્સ',
        description:
          'AI Assistant (Alt+A) ખોલીને લખો, બોલો અથવા બિલ/શીટનો ફોટો મોકલો—તે કંપની, બજેટ, સિનારિયો, લેજર, સ્ટોક, બેચ અને વાઉચર ઓટોમેટિક બનાવે છે. ઉપરથી Calculator (Alt+K), Shortcuts (Alt+H), Dark Mode, ભાષા (EN/हिंदी/ગુજ) અને Full Screen (Alt+F11) વાપરો.',
        tips: [
          'બોલી જુઓ: "Check cash balance" અથવા "Salary 5000 cash payment"',
          'બિલ કે શીટ અટેચ કરીને પૂરું Order Processing ઓટોમેટિક કરાવો',
          'ઉપરના સ્વિચરથી Smart Desk, Dashboard અને Company વચ્ચે ગમે ત્યારે જાઓ'
        ],
        actionLabel: 'AI Assistant ખોલો'
      }
    }
  }
];

interface QuickTourProps {
  isOpen: boolean;
  onClose: () => void;
  mode?: 'app' | 'preview';
  onOpenGoTo?: () => void;
  onOpenCalculator?: () => void;
  onOpenShortcuts?: () => void;
  onOpenQuickEntry?: () => void;
}

interface SpotRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export default function QuickTour({
  isOpen,
  onClose,
  mode = 'app',
  onOpenGoTo,
  onOpenCalculator,
  onOpenShortcuts,
  onOpenQuickEntry
}: QuickTourProps) {
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const [stepIndex, setStepIndex] = useState(0);
  const [showContents, setShowContents] = useState(false);
  const [spotRect, setSpotRect] = useState<SpotRect | null>(null);
  const [popoverSize, setPopoverSize] = useState({ width: 420, height: 340 });
  const popoverRef = useRef<HTMLDivElement>(null);

  const lang: 'en' | 'hi' | 'gu' = useMemo(() => {
    const code = (i18n.language || 'en').toLowerCase();
    if (code.startsWith('hi')) return 'hi';
    if (code.startsWith('gu')) return 'gu';
    return 'en';
  }, [i18n.language]);

  const currentStep = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
  const text = currentStep.copy[lang];
  const Icon = currentStep.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;
  const progressPct = Math.round(((stepIndex + 1) / TOUR_STEPS.length) * 100);

  // Reset to step 0 when opened
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      setShowContents(false);
    }
  }, [isOpen]);

  // Navigate if step specifies a route (app mode only)
  useEffect(() => {
    if (!isOpen || mode === 'preview') return;
    if (currentStep.route) {
      navigate(currentStep.route);
    }
  }, [isOpen, mode, currentStep.route, navigate]);

  const measureTarget = useCallback(() => {
    if (!isOpen || mode === 'preview' || currentStep.mode !== 'spotlight' || !currentStep.target) {
      setSpotRect(null);
      return;
    }
    const nodes = Array.from(document.querySelectorAll(currentStep.target)) as HTMLElement[];
    const visibleEl = nodes.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!visibleEl) {
      setSpotRect(null);
      return;
    }
    const rect = visibleEl.getBoundingClientRect();
    const pad = 6;
    setSpotRect({
      top: Math.max(4, rect.top - pad),
      left: Math.max(4, rect.left - pad),
      width: Math.min(window.innerWidth - 8, rect.width + pad * 2),
      height: Math.min(window.innerHeight - 8, rect.height + pad * 2)
    });
  }, [isOpen, mode, currentStep]);

  useEffect(() => {
    if (!isOpen) return;
    measureTarget();
    const t1 = setTimeout(measureTarget, 120);
    const t2 = setTimeout(measureTarget, 360);
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, stepIndex, measureTarget]);

  useLayoutEffect(() => {
    if (!isOpen || !popoverRef.current) return;
    const r = popoverRef.current.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setPopoverSize({ width: r.width, height: r.height });
    }
  }, [isOpen, stepIndex, showContents, lang]);

  const goNext = useCallback(() => {
    setShowContents(false);
    if (stepIndex < TOUR_STEPS.length - 1) {
      setStepIndex((i) => i + 1);
    } else {
      onClose();
    }
  }, [stepIndex, onClose]);

  const goPrev = useCallback(() => {
    setShowContents(false);
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  // Keyboard controls
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, onClose, goNext, goPrev]);

  const handleActionClick = () => {
    const act = currentStep.action;
    if (!act) return;
    onClose();
    if (act === 'open-ai') {
      setTimeout(() => window.dispatchEvent(new CustomEvent('open-ai-assistant')), 80);
    } else if (act === 'open-goto') {
      onOpenGoTo?.();
    } else if (act === 'open-calc') {
      onOpenCalculator?.();
    } else if (act === 'open-shortcuts') {
      onOpenShortcuts?.();
    } else if (act === 'open-quick-entry') {
      onOpenQuickEntry?.();
    }
  };

  if (!isOpen) return null;

  const uiLabels = {
    en: {
      contents: 'Topics',
      back: 'Back',
      next: 'Next',
      finish: 'Finish Tour',
      skip: 'Close',
      stepOf: `Step ${stepIndex + 1} of ${TOUR_STEPS.length}`,
      shortcutsHint: 'Use Arrow keys or Esc'
    },
    hi: {
      contents: 'सभी टॉपिक्स',
      back: 'पीछे',
      next: 'आगे',
      finish: 'टूर पूरा करें',
      skip: 'बंद करें',
      stepOf: `चरण ${stepIndex + 1} / ${TOUR_STEPS.length}`,
      shortcutsHint: 'Arrow keys या Esc दबाएं'
    },
    gu: {
      contents: 'બધા ટોપિક્સ',
      back: 'પાછળ',
      next: 'આગળ',
      finish: 'ટૂર પૂર્ણ કરો',
      skip: 'બંધ કરો',
      stepOf: `પગલું ${stepIndex + 1} / ${TOUR_STEPS.length}`,
      shortcutsHint: 'Arrow keys અથવા Esc વાપરો'
    }
  }[lang];

  // Smart clamped popover coordinates when spotlighting an element
  let popoverStyle: React.CSSProperties | undefined;
  const isCentered = !spotRect;
  if (spotRect && typeof window !== 'undefined') {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 14;
    const cardW = Math.min(430, vw - 24);
    const estH = Math.min(popoverSize.height || 340, vh - 32);

    // If spotlighted element is on the left sidebar (tall vertical strip), place popover to its right
    const isTallSidebar = spotRect.height > vh * 0.5 && spotRect.left < vw * 0.3;
    if (isTallSidebar && spotRect.left + spotRect.width + gap + cardW < vw - 12) {
      popoverStyle = {
        position: 'fixed',
        top: Math.max(64, Math.min(vh - estH - 20, spotRect.top + 36)),
        left: spotRect.left + spotRect.width + gap,
        width: cardW
      };
    } else {
      const spaceBelow = vh - (spotRect.top + spotRect.height);
      const spaceAbove = spotRect.top;
      let top =
        spaceBelow >= estH + gap || spaceBelow >= spaceAbove
          ? spotRect.top + spotRect.height + gap
          : spotRect.top - estH - gap;
      top = Math.max(16, Math.min(vh - estH - 16, top));

      let left = spotRect.left + spotRect.width / 2 - cardW / 2;
      left = Math.max(12, Math.min(vw - cardW - 12, left));

      popoverStyle = {
        position: 'fixed',
        top,
        left,
        width: cardW
      };
    }
  }

  return (
    <div
      className="fixed inset-0 z-[120] print:hidden select-text"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Tour"
      data-global-modal="true"
    >
      {/* Backdrop: either full dim (center mode) or spotlight cutout */}
      {isCentered ? (
        <div
          className="fixed inset-0 bg-[#091a2d]/65 backdrop-blur-[2px] transition-opacity"
          onClick={onClose}
        />
      ) : (
        <>
          <div className="fixed inset-0 bg-transparent" onClick={onClose} />
          <div
            className="fixed rounded-xl border-2 border-amber-400 pointer-events-none transition-all duration-200 motion-reduce:transition-none"
            style={{
              top: spotRect.top,
              left: spotRect.left,
              width: spotRect.width,
              height: spotRect.height,
              boxShadow: '0 0 0 9999px rgba(9, 26, 45, 0.62)'
            }}
          />
        </>
      )}

      {/* Card container */}
      <div
        ref={popoverRef}
        style={popoverStyle}
        className={`${
          isCentered
            ? 'fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[480px] max-w-[calc(100vw-24px)]'
            : ''
        } bg-white text-slate-900 rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-[121] flex flex-col max-h-[calc(100vh-32px)]`}
      >
        {/* Executive Navy Header */}
        <div className="bg-gradient-to-r from-[#0b1f35] via-[#0f2942] to-[#163d66] text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300 shrink-0">
              <Icon size={17} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-amber-200/90 flex items-center gap-1.5">
                <span>{uiLabels.stepOf}</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{text.category}</span>
              </div>
              <h2 className="text-sm sm:text-[15px] font-bold tracking-tight text-white truncate">
                {text.title}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowContents((v) => !v)}
              className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                showContents
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white/10 hover:bg-white/20 text-sky-100'
              }`}
              title={uiLabels.contents}
            >
              <List size={13} />
              <span className="hidden sm:inline">{uiLabels.contents}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-md bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors cursor-pointer"
              title={uiLabels.skip}
              aria-label={uiLabels.skip}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Thin Progress Bar */}
        <div className="h-1 w-full bg-slate-200 shrink-0">
          <div
            className="h-full bg-amber-400 transition-all duration-300 motion-reduce:transition-none"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Body: Either Topic Jump List OR Step Details */}
        {showContents ? (
          <div className="p-4 overflow-y-auto space-y-1 max-h-[380px]">
            {TOUR_STEPS.map((st, idx) => {
              const StIcon = st.icon;
              const isCurrent = idx === stepIndex;
              const isVisited = idx < stepIndex;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setStepIndex(idx);
                    setShowContents(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#0f2942] text-white font-bold'
                      : 'hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 text-[11px] font-bold ${
                      isCurrent
                        ? 'bg-amber-400 text-slate-950'
                        : isVisited
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {isVisited ? <CheckCircle2 size={13} /> : <StIcon size={13} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{st.copy[lang].title}</div>
                    <div className={`text-[10px] truncate ${isCurrent ? 'text-amber-200' : 'text-slate-500'}`}>
                      {st.copy[lang].category}
                    </div>
                  </div>
                  <span className={`text-[10px] tabular-nums shrink-0 ${isCurrent ? 'text-amber-300' : 'text-slate-400'}`}>
                    {idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="p-5 overflow-y-auto space-y-4">
            <p className="text-[13px] leading-relaxed text-slate-700">{text.description}</p>

            {text.tips.length > 0 && (
              <ul className="space-y-2 pt-3 border-t border-slate-100">
                {text.tips.map((tip, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-xs leading-snug text-slate-700">
                    <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            )}

            {mode !== 'preview' && currentStep.action && text.actionLabel && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleActionClick}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-[#0f2942] border border-amber-300/80 transition-colors cursor-pointer"
                >
                  <span>{text.actionLabel}</span>
                  <ExternalLink size={12} />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Footer Controls */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer whitespace-nowrap"
            >
              {uiLabels.skip}
            </button>
            <span className="hidden sm:inline text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-500 truncate flex items-center gap-1">
              <Keyboard size={11} className="inline mr-1 text-slate-400" />
              {uiLabels.shortcutsHint}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isFirst && (
              <button
                type="button"
                onClick={goPrev}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <ChevronLeft size={14} />
                <span>{uiLabels.back}</span>
              </button>
            )}
            <button
              type="button"
              onClick={goNext}
              className="px-4 py-1.5 rounded-lg bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-bold flex items-center gap-1 shadow-xs transition-colors cursor-pointer"
            >
              <span>{isLast ? uiLabels.finish : uiLabels.next}</span>
              {!isLast && <ChevronRight size={14} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

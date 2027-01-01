import React, { useState, useEffect } from 'react';
import { 
  Users, Receipt, LogOut, Search, 
  Trash2, ShieldCheck, ShieldAlert, Sparkles, RefreshCw, KeyRound, 
  UserPlus, Check, X, Edit3, Eye, EyeOff, Key, UserCheck, ShieldClose, Copy, Clock, Ban, Maximize2, Minimize2, Sun, Moon, Download 
} from 'lucide-react';
import { 
  collection, onSnapshot, doc, deleteDoc, updateDoc, setDoc,
  getDocs, query, orderBy, where
} from 'firebase/firestore';
import { db, auth, firebaseConfig } from '../firebase';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, createUserWithEmailAndPassword } from 'firebase/auth';
import { ActivationKeyRecord } from '../types';
import { toast } from 'sonner';
import { useFullscreen } from '../lib/useFullscreen';
import { useTheme } from '../lib/useTheme';

const generateSecureActivationKey = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(12);
  window.crypto.getRandomValues(bytes);
  const raw = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `GS-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
};

interface SuperAdminPanelProps {
  user: {
    uid: string;
    email: string;
    displayName: string;
  };
  onSwitchToAccounting?: () => void;
}

export default function SuperAdminPanel({ user, onSwitchToAccounting }: SuperAdminPanelProps) {
  const [usersList, setUsersList] = useState<any[]>([]);
  const [activationKeys, setActivationKeys] = useState<ActivationKeyRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const { isFullscreen, toggleFullscreen } = useFullscreen();
  const { isDark, toggleTheme } = useTheme();

  // Access Creation Mode & Form State
  const [accessMode, setAccessMode] = useState<'activation_key' | 'direct_password'>('activation_key');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'staff'>('staff');
  const [newActivationKey, setNewActivationKey] = useState(() => generateSecureActivationKey());
  const [lastIssuedKey, setLastIssuedKey] = useState<ActivationKeyRecord | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);

  // Edit User State
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editRole, setEditRole] = useState<'admin' | 'staff'>('staff');

  // Delete User Confirmation ID State
  const [deleteConfirmUserId, setDeleteConfirmUserId] = useState<string | null>(null);

  // Identity Toolkit API Enablement helper
  const [apiEnablementError, setApiEnablementError] = useState<string | null>(null);
  const [emailInUseDetails, setEmailInUseDetails] = useState<{ email: string } | null>(null);

  useEffect(() => {
    setLoading(true);
    
    // Subscribe to users collection sorted by registration date
    const unsubscribeUsers = onSnapshot(
      query(collection(db, 'users'), orderBy('createdAt', 'desc')), 
      (snapshot) => {
        const users = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        setUsersList(users);
        setLoading(false);
      },
      (err) => {
        console.error('Error fetching users collection:', err);
        toast.error('Error loading users catalog list');
        setLoading(false);
      }
    );

    const unsubscribeKeys = onSnapshot(
      query(collection(db, 'activation_keys'), orderBy('createdAt', 'desc')),
      (snapshot) => {
        const keys = snapshot.docs.map(d => ({ id: d.id, ...(d.data() as Omit<ActivationKeyRecord, 'id'>) }));
        setActivationKeys(keys);
      },
      (err) => {
        console.error('Error fetching activation keys:', err);
      }
    );

    return () => {
      unsubscribeUsers();
      unsubscribeKeys();
    };
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    // Mimic refresh feel cleanly
    setTimeout(() => {
      setRefreshing(false);
      toast.success('System stats refreshed successfully');
    }, 400);
  };

  const handleLogout = async () => {
    try {
      await auth.signOut();
      toast.success('Super admin signed out successfully');
    } catch (err: any) {
      toast.error('Logout failed: ' + err.message);
    }
  };

  const handleCopyText = async (text: string, id: string, label = 'Activation Key') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKeyId(id);
      toast.success(`${label} copied to clipboard`);
      setTimeout(() => setCopiedKeyId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      toast.error('Could not copy automatically. Please select and copy manually.');
    }
  };

  // Issue an Activation Key for first-time Login Page activation
  const handleIssueActivationKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = newEmail.toLowerCase().trim();
    const cleanName = newDisplayName.trim();
    const normalizedKey = newActivationKey.trim().toUpperCase();

    if (!cleanName || !cleanEmail || !normalizedKey) {
      toast.error('Please enter Customer Name, Email ID, and Activation Key');
      return;
    }
    if (normalizedKey.length < 6) {
      toast.error('Activation Key must be at least 6 characters');
      return;
    }

    const existingUser = usersList.find((u) => (u.email || '').toLowerCase().trim() === cleanEmail);
    if (existingUser) {
      toast.error(`Account [${cleanEmail}] already exists in Customer Registries.`);
      return;
    }

    setCreatingUser(true);
    try {
      // Revoke any older pending keys for the same email so only the newest key stays active
      const oldPending = activationKeys.filter(
        (k) => (k.email || '').toLowerCase().trim() === cleanEmail && k.status === 'pending' && k.activationKey !== normalizedKey
      );
      await Promise.all(
        oldPending.map((k) =>
          updateDoc(doc(db, 'activation_keys', k.id || k.activationKey), { status: 'revoked' })
        )
      );

      const payload: Omit<ActivationKeyRecord, 'id'> = {
        activationKey: normalizedKey,
        email: cleanEmail,
        displayName: cleanName,
        role: newRole,
        status: 'pending',
        createdBy: user.email,
        createdAt: new Date().toISOString()
      };

      await setDoc(doc(db, 'activation_keys', normalizedKey), payload);
      setLastIssuedKey({ id: normalizedKey, ...payload });
      toast.success(`Activation Key ${normalizedKey} generated for ${cleanEmail}`);

      setNewEmail('');
      setNewDisplayName('');
      setNewRole('staff');
      setNewActivationKey(generateSecureActivationKey());
    } catch (err: any) {
      console.error('Error generating activation key:', err);
      toast.error('Failed to generate activation key: ' + err.message);
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRevokeKey = async (keyRecord: ActivationKeyRecord) => {
    try {
      await updateDoc(doc(db, 'activation_keys', keyRecord.id || keyRecord.activationKey), {
        status: 'revoked'
      });
      toast.success(`Revoked activation key ${keyRecord.activationKey}`);
    } catch (err: any) {
      toast.error('Failed to revoke key: ' + err.message);
    }
  };

  const handleDeleteKeyRecord = async (keyRecord: ActivationKeyRecord) => {
    try {
      await deleteDoc(doc(db, 'activation_keys', keyRecord.id || keyRecord.activationKey));
      if (lastIssuedKey?.activationKey === keyRecord.activationKey) {
        setLastIssuedKey(null);
      }
      toast.success('Activation key entry removed');
    } catch (err: any) {
      toast.error('Failed to delete key: ' + err.message);
    }
  };

  const handleExportOfflineLicense = async (keyRecord: ActivationKeyRecord) => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        toast.error('Please sign in again to export an offline license.');
        return;
      }
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/admin/generate-offline-key', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`
        },
        body: JSON.stringify({ activationKey: keyRecord.activationKey })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        toast.error(data?.error || 'Could not generate offline .LIC file.');
        return;
      }

      const fileContent = JSON.stringify(
        {
          format: 'SmartAccountingOfflineLicenseV1',
          activationKey: keyRecord.activationKey,
          email: keyRecord.email,
          signedToken: data.signedToken,
          payload: data.payload
        },
        null,
        2
      );
      const blob = new Blob([fileContent], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = data.filename || `SmartAccounting_${keyRecord.activationKey}.lic`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded offline license ${data.filename}`);
    } catch (err: any) {
      toast.error('Offline export failed: ' + (err?.message || 'Unknown error'));
    }
  };

  // Generate a random strong password for easy entry (Direct Password fallback)
  const handleAutoGeneratePassword = () => {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%&*';
    let generated = '';
    for (let i = 0; i < 10; i++) {
      generated += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setNewPassword(generated);
    setShowPassword(true);
    toast.success('Suggested random password generated');
  };

  // Create User using secondary Auth App instance to avoid logging out super admin
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail || !newPassword || !newDisplayName) {
      toast.error('Please fill in all registration fields');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('Password must contain at least 6 characters');
      return;
    }

    setCreatingUser(true);
    setEmailInUseDetails(null);
    const tempAppName = 'temp-user-gen-' + Date.now();
    let tempApp: any = null;

    try {
      // 1. Initialize secondary Firebase app
      tempApp = initializeApp(firebaseConfig, tempAppName);
      const tempAuth = getAuth(tempApp);

      // 2. Register real user credentials
      const userCredential = await createUserWithEmailAndPassword(tempAuth, newEmail, newPassword);
      const registeredUid = userCredential.user.uid;

      // 3. Write User document to users Collection in main Firestore instance
      await setDoc(doc(db, 'users', registeredUid), {
        uid: registeredUid,
        email: newEmail.toLowerCase().trim(),
        displayName: newDisplayName.trim(),
        role: newRole,
        suspended: true,
        createdAt: new Date().toISOString()
      });

      toast.success(`Registered account [${newEmail}] with No Access (Suspended). Click Activate to grant access.`);
      
      // Reset registration form
      setNewEmail('');
      setNewPassword('');
      setNewDisplayName('');
      setNewRole('staff');
      setShowPassword(false);
      setEmailInUseDetails(null);
    } catch (err: any) {
      console.error("Register Error:", err);
      if (err.code === 'auth/email-already-in-use') {
        setEmailInUseDetails({ email: newEmail });
        toast.error('This email ID is already registered in Firebase Authentication. Since you requested re-registration, you can use the Force Re-register option.');
      } else if (err.code === 'auth/weak-password') {
        toast.error('The selected password is too weak. Must be at least 6 characters.');
      } else if (err.code === 'auth/invalid-email') {
        toast.error('The email address format is invalid.');
      } else {
        toast.error('Failed to create account: ' + err.message);
      }
    } finally {
      // 4. Safe cleanup of secondary App
      if (tempApp) {
        try {
          await deleteApp(tempApp);
        } catch (cleanupErr) {
          console.error("Error cleaning up temp app state:", cleanupErr);
        }
      }
      setCreatingUser(false);
    }
  };

  // Force clean login record and re-register
  const handleForceCleanAndRegister = async () => {
    if (!newEmail || !newPassword || !newDisplayName) {
      toast.error('Please fill in all registration fields first');
      return;
    }
    const targetEmail = newEmail.trim();
    const targetDisplayName = newDisplayName.trim();
    const targetPassword = newPassword;
    const targetRole = newRole;

    const toastId = toast.loading(`Cleaning up and re-registering ${targetEmail}...`);
    try {
      // Step 1: Call backend to purge any existing Auth account with this email
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Authentication session expired. Please sign in again.');
      }
      const response = await fetch('/api/admin/delete-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ email: targetEmail })
      });

      if (!response.ok) {
        const errorData = await response.json();
        const errMsg = errorData.error || '';
        if (errMsg.includes('identitytoolkit.googleapis.com') || errMsg.includes('Identity Toolkit') || errMsg.includes('developers.google.com')) {
          setApiEnablementError(errMsg);
          throw new Error('Identity Toolkit API must be enabled for cleanup of auth registry.');
        } else {
          throw new Error(errMsg || 'Failed to remove user from database authenticator registry.');
        }
      }

      toast.loading(`OAuth login cleaned. Retrying fresh registration for ${targetEmail}...`, { id: toastId });

      // Step 2: Perform fresh registration
      const tempAppName = 'temp-user-gen-' + Date.now();
      const tempApp = initializeApp(firebaseConfig, tempAppName);
      try {
        const tempAuth = getAuth(tempApp);
        const userCredential = await createUserWithEmailAndPassword(tempAuth, targetEmail, targetPassword);
        const registeredUid = userCredential.user.uid;

        // Write User document to users Collection in main Firestore instance
        await setDoc(doc(db, 'users', registeredUid), {
          uid: registeredUid,
          email: targetEmail.toLowerCase(),
          displayName: targetDisplayName,
          role: targetRole,
          suspended: true,
          createdAt: new Date().toISOString()
        });

        toast.success(`Forced re-registration completed for [${targetEmail}] with No Access (Suspended).`, { id: toastId });
        
        // Reset state
        setNewEmail('');
        setNewPassword('');
        setNewDisplayName('');
        setNewRole('staff');
        setShowPassword(false);
        setEmailInUseDetails(null);
      } finally {
        await deleteApp(tempApp);
      }
    } catch (err: any) {
      console.error("Force clean & register failed:", err);
      toast.error('Failed to clear and re-register: ' + err.message, { id: toastId });
    }
  };

  // Suspend or Reactivate Account
  const handleToggleSuspension = async (userRecord: any) => {
    if (userRecord.email === 'patelmunaf90@gmail.com') {
      toast.error('Cannot suspend the root Super Admin account!');
      return;
    }

    const nextSuspendedState = !userRecord.suspended;
    try {
      await updateDoc(doc(db, 'users', userRecord.id), {
        suspended: nextSuspendedState
      });
      toast.success(
        nextSuspendedState 
          ? `Suspended account access for ${userRecord.email}` 
          : `Re-activated account access for ${userRecord.email}`
      );
    } catch (err: any) {
      toast.error('Failed to update suspension status: ' + err.message);
    }
  };

  // Delete User Profile
  const handleDeleteUser = async (userId: string, userEmail: string) => {
    if (userEmail === 'patelmunaf90@gmail.com') {
      toast.error('Cannot delete the root Super Admin account!');
      return;
    }

    setApiEnablementError(null);
    const toastId = toast.loading(`Deleting ${userEmail} and all associated company data...`);

    try {
      // 1. Find all companies created by this user
      const companiesQuery = query(collection(db, 'companies'), where('createdBy', '==', userId));
      const companiesSnap = await getDocs(companiesQuery);
      
      const assocCollections = [
        'ledgers', 'products', 'vouchers', 'godowns', 
        'costCenters', 'costCategories', 'employees', 'payruns', 'payheads',
        'voucher_templates'
      ];

      // For each company, delete its associated data
      for (const compDoc of companiesSnap.docs) {
        const companyId = compDoc.id;
        
        // Delete all associated files or references in parallel
        for (const colName of assocCollections) {
          const q = query(collection(db, colName), where('companyId', '==', companyId));
          const snap = await getDocs(q);
          
          const deletePromises = snap.docs.map(d => deleteDoc(d.ref));
          await Promise.all(deletePromises);
        }
        
        // Finally, delete the company itself
        await deleteDoc(compDoc.ref);
      }

      // 2. Delete user's profile document from Firestore 'users' collection
      await deleteDoc(doc(db, 'users', userId));

      // 2b. Remove any activation keys tied to this email
      const matchingKeys = activationKeys.filter(
        (k) => (k.email || '').toLowerCase().trim() === userEmail.toLowerCase().trim()
      );
      await Promise.all(
        matchingKeys.map((k) => deleteDoc(doc(db, 'activation_keys', k.id || k.activationKey)).catch(() => {}))
      );

      // 3. Delete the user from Firebase Authentication gracefully (could be restricted by Cloud API permissions)
      let authRegistryCleared = true;
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) {
          throw new Error('Authentication session expired. Please sign in again.');
        }
        const response = await fetch('/api/admin/delete-user', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`
          },
          body: JSON.stringify({ uid: userId, email: userEmail })
        });

        if (!response.ok) {
          const errorData = await response.json();
          const errMsg = errorData.error || '';
          if (errMsg.includes('identitytoolkit.googleapis.com') || errMsg.includes('Identity Toolkit') || errMsg.includes('developers.google.com')) {
            setApiEnablementError(errMsg);
            authRegistryCleared = false;
          } else {
            throw new Error(errMsg || 'Failed to remove user from database authenticator registry.');
          }
        }
      } catch (authError: any) {
        console.warn('Authentication registry delete failed but ignored:', authError);
        authRegistryCleared = false;
      }

      if (authRegistryCleared) {
        toast.success(`Customer ${userEmail} and all associated data deleted successfully.`, { id: toastId });
      } else {
        toast.success(`Customer database profile and all company items deleted! Access is permanently blocked.`, { id: toastId, duration: 6000 });
      }
      setDeleteConfirmUserId(null); // Reset confirmation state
    } catch (err: any) {
      console.error('Failed to complete cascade deletion:', err);
      toast.error('Failed to complete cascade deletion: ' + err.message, { id: toastId });
    }
  };

  // Inline Editing Trigger
  const handleStartEdit = (userRecord: any) => {
    setEditingUserId(userRecord.id);
    setEditDisplayName(userRecord.displayName || '');
    setEditRole(userRecord.role || 'staff');
  };

  // Save Inline Edit Changes
  const handleSaveEdit = async (userId: string) => {
    if (!editDisplayName.trim()) {
      toast.error('Display Name cannot be empty');
      return;
    }

    try {
      await updateDoc(doc(db, 'users', userId), {
        displayName: editDisplayName.trim(),
        role: editRole
      });
      toast.success('User credentials updated successfully');
      setEditingUserId(null);
    } catch (err: any) {
      toast.error('Failed to update credentials: ' + err.message);
    }
  };

  const filteredUsers = usersList
    .filter(u => u.email !== 'patelmunaf90@gmail.com')
    .filter(u => 
      (u.displayName || '').toLowerCase().includes(userSearch.toLowerCase()) ||
      (u.email || '').toLowerCase().includes(userSearch.toLowerCase()) ||
      (u.activationKey || '').toLowerCase().includes(userSearch.toLowerCase())
    );

  const filteredKeys = activationKeys.filter(k =>
    (k.displayName || '').toLowerCase().includes(userSearch.toLowerCase()) ||
    (k.email || '').toLowerCase().includes(userSearch.toLowerCase()) ||
    (k.activationKey || '').toLowerCase().includes(userSearch.toLowerCase())
  );

  const activeCount = usersList
    .filter(u => u.email !== 'patelmunaf90@gmail.com')
    .filter(u => !u.suspended).length;

  const suspendedCount = usersList
    .filter(u => u.email !== 'patelmunaf90@gmail.com')
    .filter(u => u.suspended).length;

  const pendingKeysCount = activationKeys.filter(k => k.status === 'pending').length;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#f6f8fa] dark:bg-[#07111e] font-sans p-4 md:p-6 text-slate-800 dark:text-slate-100">
      
      {/* Airy Cloud Super Admin Top Header */}
      <div className="max-w-7xl w-full mx-auto flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4 bg-white dark:bg-[#0f1f33] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-800 p-4 md:p-5 rounded-xl shadow-xs shrink-0">
        <div className="flex items-center space-x-3.5">
          <div className="bg-teal-700 text-white px-3.5 py-2.5 rounded-xl font-black text-base shadow-xs">
            SA
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight flex items-center gap-2 text-slate-900 dark:text-white">
              Smart Accounting Super Admin
              <Sparkles size={15} className="text-teal-600 dark:text-teal-400" />
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Signed in: <strong className="text-slate-800 dark:text-slate-200">{user.email}</strong> · License &amp; System Control Center
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onSwitchToAccounting && (
            <button 
              onClick={onSwitchToAccounting}
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white font-semibold text-xs rounded-lg flex items-center gap-1.5 transition-colors shadow-xs cursor-pointer"
            >
              <Receipt size={14} />
              Open Workspace
            </button>
          )}
          <button 
            onClick={toggleTheme}
            className="p-2 border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center transition-colors cursor-pointer"
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button 
            onClick={toggleFullscreen}
            className="p-2 border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
          <button 
            onClick={handleRefresh}
            className={`p-2 border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${refreshing ? 'animate-spin' : ''}`}
            title="Refresh statistics counters"
          >
            <RefreshCw size={16} />
          </button>
          <button 
            onClick={handleLogout}
            className="px-3.5 py-2 bg-white dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800/60 font-semibold text-xs rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogOut size={14} />
            Logout
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar max-w-7xl w-full mx-auto space-y-4 pb-6">

      {apiEnablementError && (
        <div id="gcp-api-alert" className="max-w-7xl mx-auto mb-6 p-4 bg-amber-50 border border-amber-300 rounded-xl shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4 animate-in fade-in duration-300">
          <div className="flex-1">
            <h3 className="text-xs font-black text-amber-900 uppercase tracking-wider flex items-center gap-2">
              <ShieldAlert className="text-amber-600 cursor-default" size={18} />
              Identity Toolkit API Configuration Required
            </h3>
            <p className="text-[11px] text-amber-800 mt-1">
              To allow user accounts to be permanently dropped from Firebase Authentication (so they can be re-registered immediately), please open the link below and click <strong>"Enable"</strong> in your Google Cloud Project account:
            </p>
            <span className="text-[10px] block font-mono bg-amber-100/50 p-1.5 rounded text-amber-700 mt-2 truncate">
              {apiEnablementError}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0 w-full md:w-auto mt-2 md:mt-0 justify-end">
            <a 
              href="https://console.developers.google.com/apis/api/identitytoolkit.googleapis.com/overview?project=471849216968"
              target="_blank"
              rel="noreferrer"
              className="px-3 py-1.5 bg-amber-700 hover:bg-amber-800 text-white font-bold text-[10px] uppercase tracking-wider rounded-lg transition-all flex items-center gap-1"
            >
              Enable API ↗
            </a>
            <button 
              onClick={() => setApiEnablementError(null)}
              className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-[10px] uppercase tracking-wider rounded-lg transition-all"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Overview Stats Bento Widgets */}
      <div className="max-w-7xl mx-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-[#0f2942] px-4 py-1.5 text-[10px] text-amber-300 uppercase font-bold tracking-wider">
            Total Registered Users
          </div>
          <div className="p-4 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-[#0f2942] tabular-nums">{loading ? '...' : usersList.filter(u => u.email !== 'patelmunaf90@gmail.com').length}</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">All customer registries</p>
            </div>
            <div className="p-2.5 bg-blue-50 text-[#0f2942] rounded-lg">
              <Users size={22} />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-[#0f2942] px-4 py-1.5 text-[10px] text-amber-300 uppercase font-bold tracking-wider">
            Pending Activation Keys
          </div>
          <div className="p-4 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-amber-700 tabular-nums">{loading ? '...' : pendingKeysCount}</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">Awaiting first-time setup</p>
            </div>
            <div className="p-2.5 bg-amber-50 text-amber-700 rounded-lg">
              <KeyRound size={22} />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-[#0f2942] px-4 py-1.5 text-[10px] text-amber-300 uppercase font-bold tracking-wider">
            Active Accounts
          </div>
          <div className="p-4 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-emerald-700 tabular-nums">{loading ? '...' : activeCount}</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">Able to login &amp; operate</p>
            </div>
            <div className="p-2.5 bg-emerald-50 text-emerald-700 rounded-lg">
              <UserCheck size={22} />
            </div>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="bg-[#0f2942] px-4 py-1.5 text-[10px] text-amber-300 uppercase font-bold tracking-wider">
            Suspended Access
          </div>
          <div className="p-4 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-rose-600 tabular-nums">{loading ? '...' : suspendedCount}</h2>
              <p className="text-[11px] text-amber-700 font-semibold mt-0.5">Access restricted</p>
            </div>
            <div className="p-2.5 bg-rose-50 text-rose-600 rounded-lg">
              <ShieldAlert size={22} />
            </div>
          </div>
        </div>
      </div>

      {/* Main Structural Layout: Form (Left) vs Listing Catalog (Right) */}
      <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        
        {/* LEFT COLUMN: Grant New Access & Generate Activation Key */}
        <div className="lg:col-span-4 bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between h-fit">
          <div>
            <div className="flex items-center space-x-2 text-[#0f2942] mb-4 pb-3 border-b border-slate-100">
              <div className="p-2 bg-blue-50 text-blue-600 rounded-lg">
                <KeyRound size={18} />
              </div>
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wider">Grant New Access</h2>
                <p className="text-[10px] text-slate-500">Issue Activation Key or Direct Account</p>
              </div>
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-4 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setAccessMode('activation_key')}
                className={`py-1.5 px-2 rounded-md transition-all cursor-pointer ${
                  accessMode === 'activation_key'
                    ? 'bg-[#0f2942] text-amber-300 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Activation Key
              </button>
              <button
                type="button"
                onClick={() => setAccessMode('direct_password')}
                className={`py-1.5 px-2 rounded-md transition-all cursor-pointer ${
                  accessMode === 'direct_password'
                    ? 'bg-[#0f2942] text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Direct Password
              </button>
            </div>

            {accessMode === 'activation_key' ? (
              <form onSubmit={handleIssueActivationKey} className="space-y-4">
                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Company / Customer Name</label>
                  <input 
                    type="text"
                    required
                    placeholder="e.g. Acme Corp Ltd"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Email (Login User ID)</label>
                  <input 
                    type="email"
                    required
                    placeholder="customer@email.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono bg-white text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Assigned Role</label>
                  <select 
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'admin' | 'staff')}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white text-slate-800 outline-none focus:border-blue-600"
                  >
                    <option value="staff">Staff Assistant (Standard)</option>
                    <option value="admin">Administrator (Complete Org Control)</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-[11px] text-slate-600 font-bold uppercase">Activation Key</label>
                    <button 
                      type="button"
                      onClick={() => setNewActivationKey(generateSecureActivationKey())}
                      className="text-[10px] text-blue-600 hover:underline font-bold flex items-center gap-1 uppercase cursor-pointer"
                    >
                      <RefreshCw size={10} /> Regenerate
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input 
                      type="text"
                      required
                      value={newActivationKey}
                      onChange={(e) => setNewActivationKey(e.target.value.toUpperCase())}
                      className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono font-extrabold tracking-wider bg-amber-50/60 text-[#0f2942] outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyText(newActivationKey, 'form-key')}
                      className="p-2 border border-slate-300 bg-slate-50 hover:bg-slate-100 rounded-lg text-slate-700 cursor-pointer"
                      title="Copy Activation Key"
                    >
                      {copiedKeyId === 'form-key' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={creatingUser}
                  className="w-full mt-2 bg-gradient-to-r from-[#0f2942] to-blue-700 hover:from-[#163d66] hover:to-blue-600 text-amber-300 py-2.5 px-4 rounded-xl font-bold uppercase tracking-wider text-xs shadow-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 cursor-pointer"
                >
                  {creatingUser ? (
                    <>
                      <RefreshCw size={14} className="animate-spin" />
                      Generating Key...
                    </>
                  ) : (
                    <>
                      <KeyRound size={14} />
                      Generate Key &amp; Grant Access
                    </>
                  )}
                </button>

                {lastIssuedKey && (
                  <div className="mt-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800">Key Generated Ready to Share</span>
                      <span className="text-[10px] font-bold text-emerald-700 uppercase">{lastIssuedKey.role}</span>
                    </div>
                    <div className="text-[11px] text-slate-700">
                      <div>User ID: <strong className="font-mono text-slate-900">{lastIssuedKey.email}</strong></div>
                      <div className="mt-1 bg-white border border-emerald-300 rounded-lg px-3 py-2 font-mono font-black text-sm tracking-widest text-[#0f2942] select-all text-center">
                        {lastIssuedKey.activationKey}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => handleCopyText(lastIssuedKey.activationKey, 'last-key-only')}
                        className="py-1.5 px-2 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-lg text-[10px] font-bold uppercase flex items-center justify-center gap-1 cursor-pointer"
                      >
                        {copiedKeyId === 'last-key-only' ? <Check size={12} /> : <Copy size={12} />}
                        <span>Copy Key</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyText(
                            `Smart Accounting (AI Edition) Activation\nUser ID (Email): ${lastIssuedKey.email}\nActivation Key: ${lastIssuedKey.activationKey}\nWorks in Online Web & Offline Desktop PC.\nSteps: Open Login Page -> Click "Activate New License" -> Enter Key, Email ID, Create Password & Retype Password.`,
                            'last-key-full',
                            'Access invite details'
                          )
                        }
                        className="py-1.5 px-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold uppercase flex items-center justify-center gap-1 cursor-pointer"
                      >
                        {copiedKeyId === 'last-key-full' ? <Check size={12} /> : <Copy size={12} />}
                        <span>Invite</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportOfflineLicense(lastIssuedKey)}
                        className="py-1.5 px-2 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-lg text-[10px] font-bold uppercase flex items-center justify-center gap-1 cursor-pointer"
                        title="Download signed .LIC file for air-gapped offline PCs"
                      >
                        <Download size={12} />
                        <span>.LIC</span>
                      </button>
                    </div>
                    <p className="text-[10px] text-emerald-800/80 text-center">
                      Supports both Online Web &amp; Offline Desktop PC activation.
                    </p>
                  </div>
                )}
              </form>
            ) : (
              <form onSubmit={handleCreateUser} className="space-y-4">
                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Company / Customer Name</label>
                  <input 
                    type="text"
                    required
                    placeholder="e.g. Acme Corp Ltd"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Email (Login User ID)</label>
                  <input 
                    type="email"
                    required
                    placeholder="customer@email.com"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs font-mono bg-white text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                  />
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-[11px] text-slate-600 font-bold uppercase">Password</label>
                    <button 
                      type="button"
                      onClick={handleAutoGeneratePassword}
                      className="text-[10px] text-blue-600 hover:underline font-bold flex items-center gap-1 uppercase cursor-pointer"
                    >
                      <Key size={10} /> Auto-Generate
                    </button>
                  </div>
                  <div className="relative">
                    <input 
                      type={showPassword ? 'text' : 'password'}
                      required
                      placeholder="Enter min. 6 chars"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg pl-3 pr-10 py-2 text-xs font-mono bg-white text-slate-800 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 focus:outline-none"
                    >
                      {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-600 font-bold uppercase mb-1">Assigned Role</label>
                  <select 
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'admin' | 'staff')}
                    className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white text-slate-800 outline-none focus:border-blue-600"
                  >
                    <option value="staff">Staff Assistant (Standard)</option>
                    <option value="admin">Administrator (Complete Org Control)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={creatingUser}
                  className="w-full mt-2 bg-gradient-to-r from-[#0f2942] to-blue-700 hover:from-[#163d66] hover:to-blue-600 text-amber-300 py-2.5 px-4 rounded-xl font-bold uppercase tracking-wider text-xs shadow-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  {creatingUser ? (
                    <>
                      <RefreshCw size={14} className="animate-spin" />
                      Registering Account...
                    </>
                  ) : (
                    <>
                      <UserPlus size={14} />
                      Register Customer
                    </>
                  )}
                </button>

                {emailInUseDetails && (
                  <div className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-xl animate-in fade-in duration-200">
                    <span className="text-[10px] font-black uppercase tracking-wider text-rose-800 block">Email Already In Auth Registry</span>
                    <p className="text-[11px] text-rose-700 mt-1">
                      The email <strong>{emailInUseDetails.email}</strong> is locked in Firebase Auth. To force clean the login record and register as a fresh ID, click the button below:
                    </p>
                    <button
                      type="button"
                      onClick={handleForceCleanAndRegister}
                      className="w-full mt-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold py-1.5 px-3 rounded-lg text-[10px] uppercase tracking-wider transition-all"
                    >
                      Force Re-register
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>

          <div className="mt-6 bg-slate-50 border border-slate-200 rounded-xl p-4 text-[11px] text-slate-600 space-y-1.5">
            <span className="font-bold text-[#0f2942] uppercase block">Activation Flow Guide:</span>
            <p>1. Generate an <strong>Activation Key</strong> for the customer email.</p>
            <p>2. Customer opens Login page &rarr; <strong>First-Time Activation</strong>, enters Key, Email ID, Password &amp; Retype Password to activate their account.</p>
          </div>
        </div>

        {/* RIGHT COLUMN: Activation Keys & Customers Catalog Listing */}
        <div className="lg:col-span-8 space-y-6">
          {/* Issued Activation Keys Table */}
          {activationKeys.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="border-b border-slate-200 flex flex-col sm:flex-row justify-between sm:items-center bg-slate-50 p-4 gap-2">
                <div>
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0f2942] flex items-center gap-1.5">
                    <KeyRound size={14} className="text-amber-600" />
                    Issued Activation Keys ({filteredKeys.length})
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">Share pending keys with customers for first-time ID &amp; password setup</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#0f2942] text-white uppercase text-[10px] font-bold tracking-wider">
                      <th className="p-3.5">Customer / User ID</th>
                      <th className="p-3.5">Activation Key</th>
                      <th className="p-3.5">Role</th>
                      <th className="p-3.5">Status</th>
                      <th className="p-3.5 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredKeys.map((k) => (
                      <tr key={k.id || k.activationKey} className="even:bg-slate-50/70 hover:bg-blue-50/40">
                        <td className="p-3.5">
                          <div className="font-bold text-[#0f2942]">{k.displayName}</div>
                          <div className="text-[11px] text-slate-500 font-mono">{k.email}</div>
                        </td>
                        <td className="p-3.5">
                          <div className="inline-flex items-center gap-1.5 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-md font-mono font-bold text-[#0f2942] tracking-wider">
                            <span>{k.activationKey}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyText(k.activationKey, k.activationKey)}
                              className="text-slate-500 hover:text-blue-700 cursor-pointer"
                              title="Copy Activation Key"
                            >
                              {copiedKeyId === k.activationKey ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                            </button>
                          </div>
                        </td>
                        <td className="p-3.5">
                          <span className="px-2 py-0.5 rounded font-bold uppercase text-[10px] bg-slate-100 text-slate-700 border border-slate-200">
                            {k.role}
                          </span>
                        </td>
                        <td className="p-3.5">
                          {k.status === 'pending' ? (
                            <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 font-bold uppercase text-[9px] tracking-wider rounded-md inline-flex items-center gap-1">
                              <Clock size={10} /> Pending
                            </span>
                          ) : k.status === 'activated' ? (
                            <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold uppercase text-[9px] tracking-wider rounded-md inline-flex items-center gap-1">
                              <ShieldCheck size={10} /> Activated
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-rose-50 text-rose-700 border border-rose-200 font-bold uppercase text-[9px] tracking-wider rounded-md inline-flex items-center gap-1">
                              <Ban size={10} /> Revoked
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {k.status !== 'revoked' && (
                              <button
                                type="button"
                                onClick={() => handleExportOfflineLicense(k)}
                                className="px-2 py-1 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded-md font-bold text-[10px] uppercase inline-flex items-center gap-1 cursor-pointer"
                                title="Download signed offline .LIC file"
                              >
                                <Download size={10} />
                                <span>.LIC</span>
                              </button>
                            )}
                            {k.status === 'pending' && (
                              <button
                                type="button"
                                onClick={() => handleRevokeKey(k)}
                                className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-md font-bold text-[10px] uppercase cursor-pointer"
                                title="Revoke pending key"
                              >
                                Revoke
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteKeyRecord(k)}
                              className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-md cursor-pointer"
                              title="Remove key record"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          
          <div className="border-b border-slate-200 flex flex-col sm:flex-row justify-between sm:items-center bg-slate-50 p-4 gap-2">
            <div>
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#0f2942]">Authorized Customer Registries</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">Active controls for customer access permission, block, suspend &amp; edits</p>
            </div>

            {/* Custom Search Filter */}
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
              <input
                type="text"
                placeholder="Search Customers or Keys..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-700 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>

          {loading ? (
            <div className="p-16 text-center text-slate-400">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-3"></div>
              Synchronizing global database user directories...
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#0f2942] text-white uppercase text-[10px] font-bold tracking-wider">
                    <th className="p-4">Customer Details</th>
                    <th className="p-4">Assigned Role</th>
                    <th className="p-4">Registry Date</th>
                    <th className="p-4">Account Status</th>
                    <th className="p-4 text-center">Actions Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-12 text-center text-slate-400">
                        No registered customer accounts matching search filters.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const isEditing = editingUserId === u.id;
                      return (
                        <tr key={u.id} className={`even:bg-slate-50/70 hover:bg-blue-50/50 transition-colors ${u.suspended ? 'bg-rose-50/30' : ''}`}>
                          {/* Name + Email Column */}
                          <td className="p-4">
                            {isEditing ? (
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 uppercase font-bold block">Edit Customer Name:</span>
                                <input 
                                  type="text"
                                  value={editDisplayName}
                                  onChange={(e) => setEditDisplayName(e.target.value)}
                                  className="w-full p-1.5 border border-slate-300 rounded-md bg-white text-xs text-slate-800 focus:border-blue-600 outline-none"
                                />
                              </div>
                            ) : (
                              <div>
                                <div className="font-bold text-[#0f2942] flex items-center gap-1.5">
                                  {u.displayName || 'Unnamed Customer'}
                                  {u.email === 'patelmunaf90@gmail.com' && (
                                    <span className="px-1.5 py-0.5 bg-amber-400 text-[#0f2942] rounded font-black uppercase text-[8px] tracking-tighter">Root Support</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono mt-0.5">{u.email}</div>
                                {u.activationKey && (
                                  <div className="text-[10px] text-emerald-700 font-mono mt-0.5">Key: {u.activationKey}</div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Role Column */}
                          <td className="p-4">
                            {isEditing ? (
                              <div className="space-y-1">
                                <span className="text-[10px] text-slate-500 uppercase font-bold block">Role:</span>
                                <select 
                                  value={editRole}
                                  onChange={(e) => setEditRole(e.target.value as 'admin' | 'staff')}
                                  className="p-1.5 border border-slate-300 rounded-md bg-white text-xs text-slate-800 outline-none"
                                >
                                  <option value="staff">Staff</option>
                                  <option value="admin">Admin</option>
                                </select>
                              </div>
                            ) : (
                              <span className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] border ${
                                u.role === 'admin' 
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200' 
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}>
                                {u.role || 'staff'}
                              </span>
                            )}
                          </td>

                          {/* Registry Date Column */}
                          <td className="p-4 text-slate-500 font-mono text-[11px] tabular-nums">
                            {u.createdAt ? new Date(u.createdAt).toLocaleDateString(undefined, {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric'
                            }) : 'N/A'}
                          </td>

                          {/* Status Field Column */}
                          <td className="p-4">
                            {u.suspended ? (
                              <span className="px-2.5 py-0.5 bg-rose-100 text-rose-700 border border-rose-200 font-bold uppercase text-[9px] tracking-wider rounded-md inline-flex items-center gap-1">
                                <ShieldClose size={10} /> Suspended
                              </span>
                            ) : (
                              <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold uppercase text-[9px] tracking-wider rounded-md inline-flex items-center gap-1">
                                <ShieldCheck size={10} /> Active
                              </span>
                            )}
                          </td>

                          {/* Actions Panel Buttons */}
                          <td className="p-4 text-center">
                            {u.email === 'patelmunaf90@gmail.com' ? (
                              <span className="text-[10px] text-slate-400 italic">Immutable System Account</span>
                            ) : (
                              <div className="flex items-center justify-center space-x-2">
                                
                                {/* Edit Mode Controls */}
                                {isEditing ? (
                                  <>
                                    <button
                                      onClick={() => handleSaveEdit(u.id)}
                                      className="p-1.5 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-md transition-all flex items-center gap-0.5 text-[10px] font-bold uppercase"
                                      title="Save Changes"
                                    >
                                      <Check size={11} /> Save
                                    </button>
                                    <button
                                      onClick={() => setEditingUserId(null)}
                                      className="p-1.5 px-2 bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-md transition-all flex items-center gap-0.5 text-[10px] font-bold uppercase"
                                      title="Cancel"
                                    >
                                      <X size={11} /> Cancel
                                    </button>
                                  </>
                                ) : (
                                  <>
                                  {deleteConfirmUserId === u.id ? (
                                    <div className="flex items-center space-x-1 bg-rose-50 border border-rose-200 rounded-lg p-1 animate-in fade-in duration-200">
                                      <span className="text-[9px] text-rose-700 font-black uppercase px-1">Delete?</span>
                                      <button
                                        onClick={() => handleDeleteUser(u.id, u.email)}
                                        className="p-1 px-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-[9px] rounded uppercase transition-all"
                                      >
                                        Yes
                                      </button>
                                      <button
                                        onClick={() => setDeleteConfirmUserId(null)}
                                        className="p-1 px-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-[9px] rounded uppercase transition-all"
                                      >
                                        No
                                      </button>
                                    </div>
                                  ) : (
                                    <>
                                      <button
                                        onClick={() => handleStartEdit(u)}
                                        className="p-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-md font-bold transition-all text-[10px] flex items-center gap-1 uppercase"
                                        title="Edit Customer Profile"
                                      >
                                        <Edit3 size={11} />
                                        Edit
                                      </button>
                                      
                                      {/* Suspend / Resume Access Toggle */}
                                      <button
                                        onClick={() => handleToggleSuspension(u)}
                                        className={`p-1.5 px-2 font-bold text-[10px] border rounded-md transition-all flex items-center gap-1 uppercase ${
                                          u.suspended 
                                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200' 
                                            : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200'
                                        }`}
                                        title={u.suspended ? 'Reactivate access' : 'Temporarily suspend login'}
                                      >
                                        {u.suspended ? 'Activate' : 'Suspend'}
                                      </button>

                                      {/* Delete Registration Profile */}
                                      <button
                                        onClick={() => setDeleteConfirmUserId(u.id)}
                                        className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-md transition-all"
                                        title="Delete user permanently"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </>
                                  )}
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
          </div>
        </div>
      </div>

      </div>

      <div className="max-w-7xl mx-auto text-center mt-2 no-print shrink-0">
        <p className="text-[11px] text-slate-500 tracking-tight">
          Global Software ERP Corporate System Platform • Designed and Managed by Global Software Solutions Team • Contact Support: <a href="mailto:patelmunaf90@gmail.com" className="text-blue-600 font-bold hover:underline">patelmunaf90@gmail.com</a>
        </p>
      </div>
    </div>
  );
}

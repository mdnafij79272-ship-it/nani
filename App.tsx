
import React, { createContext, useState, useContext, ReactNode, useEffect } from 'react';
import { HashRouter, Routes, Route, Outlet, Navigate, NavLink, useLocation } from 'react-router-dom';
import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signOut, User } from 'firebase/auth';
import { getFirestore, doc, getDoc, updateDoc, collection, query, where, getDocs, Timestamp, writeBatch, increment, serverTimestamp } from 'firebase/firestore';

import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import HomePage from './pages/HomePage';
import TaskPage from './pages/TaskPage';
import ProfilePage from './pages/ProfilePage';
import PlaceholderPage from './pages/PlaceholderPage';
import DepositPage from './pages/DepositPage';
import WithdrawPage from './pages/WithdrawPage';
import SupportPage from './pages/SupportPage';
import ReferPage from './pages/ReferPage';
import HistoryPage from './pages/HistoryPage';
import PersonalInfoPage from './pages/PersonalInfoPage';
import BankAccountPage from './pages/BankAccountPage';
import { HomeIcon, TaskIcon, ProfileIcon } from './components/icons';

// --- FIREBASE SETUP ---
const firebaseConfig = {
  apiKey: "AIzaSyB2926TXv7rQ0bpZcixF3ovMxNNplv75_U",
  authDomain: "money-mining-73f24.firebaseapp.com",
  projectId: "money-mining-73f24",
  storageBucket: "money-mining-73f24.appspot.com",
  messagingSenderId: "927650483451",
  appId: "1:927650483451:web:b7da62ed1e71aa5ecd745e",
  measurementId: "G-92PE1YCLPE"
};


const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// --- AUTOMATIC PAYOUT PROCESSING ---
export const processExpiredPlans = async (user: User) => {
    try {
        // Step 1: Fetch all available plans and the user's active plans.
        const plansQuery = collection(db, 'plans');
        const userPlansQuery = query(collection(db, 'user_plans'), where('userId', '==', user.uid), where('status', '==', 'active'));
        
        const [plansSnapshot, userPlanSnapshot] = await Promise.all([
            getDocs(plansQuery),
            getDocs(userPlansQuery)
        ]);
        
        const plansMap = new Map<string, { returnAmount: number; name: string }>();
        plansSnapshot.forEach(doc => {
            const data = doc.data();
            if (typeof data.returnAmount === 'number' && typeof data.name === 'string') {
                plansMap.set(doc.id, { returnAmount: data.returnAmount, name: data.name });
            }
        });

        // Step 2: Identify expired plans and process them in a batch.
        const now = new Date();
        const batch = writeBatch(db);
        let batchHasWrites = false;

        for (const userPlanDoc of userPlanSnapshot.docs) {
            const userPlan = {
                docId: userPlanDoc.id,
                ...userPlanDoc.data()
            };
            const expiryDate = (userPlan.expiryDate as Timestamp).toDate();

            if (now > expiryDate) {
                const planDetails = plansMap.get(userPlan.planId);
                const returnAmount = userPlan.returnAmount ?? planDetails?.returnAmount;
                const planName = userPlan.planName ?? planDetails?.name;

                if (typeof returnAmount === 'number' && planName) {
                    batchHasWrites = true;
                    
                    // 1. Add return amount to user's balance
                    const userDocRef = doc(db, 'users', user.uid);
                    batch.update(userDocRef, { balance: increment(returnAmount) });

                    // 2. Mark the user plan as 'expired' to prevent re-processing
                    const userPlanDocRef = doc(db, 'user_plans', userPlan.docId);
                    batch.update(userPlanDocRef, { status: 'expired' });
                    
                    // 3. Create an 'approved' payout record for transaction history
                    const payoutDocRef = doc(collection(db, 'payouts'));
                    batch.set(payoutDocRef, {
                        userId: user.uid,
                        amount: returnAmount,
                        planName: planName,
                        status: 'approved', // Automatically approved
                        createdAt: serverTimestamp(),
                        userPlanDocId: userPlan.docId,
                    });
                } else {
                    console.error(`Return amount or plan name is missing for expired planId: ${userPlan.planId}. Skipping payout.`);
                }
            }
        }
        
        // Step 3: Commit the batch if any plans were processed.
        if (batchHasWrites) {
            await batch.commit();
            return true;
        }
        return false;
    } catch (err) {
        console.error("Error processing expired plans:", err);
        return false;
    }
};


// --- AUTHENTICATION CONTEXT ---
interface UserProfile {
    name: string;
    email: string;
    mobile: string;
    balance: number;
    referralCode: string;
    referredBy?: string;
    uid: string;
}

interface AuthContextType {
  currentUser: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  logout: () => void;
  refreshUserProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchUserProfile = async (user: User) => {
    const userDocRef = doc(db, 'users', user.uid);
    const userDoc = await getDoc(userDocRef);
    if (userDoc.exists()) {
        const profileData = userDoc.data();
        
        if (!profileData.referralCode) {
            const newReferralCode = user.uid.substring(0, 5).toUpperCase();
            await updateDoc(userDocRef, {
                referralCode: newReferralCode
            });
            profileData.referralCode = newReferralCode;
        }

        setUserProfile({ uid: user.uid, ...profileData } as UserProfile);
    } else {
      console.error("No user profile found in Firestore for UID:", user.uid);
      setUserProfile(null);
    }
  };
  
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        await processExpiredPlans(user); // Create payout requests automatically on login.
        await fetchUserProfile(user); // Then fetch the profile.
      } else {
        setUserProfile(null);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const logout = () => {
    signOut(auth);
  };
  
  const refreshUserProfile = async () => {
    if (auth.currentUser) {
        await fetchUserProfile(auth.currentUser);
    }
  };

  return (
    <AuthContext.Provider value={{ currentUser, userProfile, loading, logout, refreshUserProfile }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

// --- PROTECTED ROUTE & LAYOUTS ---
const ProtectedRoute: React.FC = () => {
  const { currentUser, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  }

  if (!currentUser) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
};

const BottomNav: React.FC = () => {
    const navItems = [
        { path: '/', label: 'Home', icon: HomeIcon },
        { path: '/tasks', label: 'Plan', icon: TaskIcon },
        { path: '/profile', label: 'Profile', icon: ProfileIcon },
    ];

    return (
        <div className="fixed bottom-0 left-0 right-0 max-w-sm mx-auto bg-white shadow-[0_-2px_10px_rgba(0,0,0,0.1)] rounded-t-2xl">
            <div className="flex justify-around items-center h-16">
                {navItems.map((item) => (
                    <NavLink
                        key={item.path}
                        to={item.path}
                        end
                        className={({ isActive }) =>
                            `flex flex-col items-center justify-center space-y-1 w-full text-sm font-medium transition-colors duration-200 ${
                                isActive ? 'text-purple-600' : 'text-gray-500 hover:text-purple-500'
                            }`
                        }
                    >
                        <item.icon className="h-6 w-6" />
                        <span>{item.label}</span>
                    </NavLink>
                ))}
            </div>
        </div>
    );
};

const MainLayout: React.FC = () => {
  return (
    <div className="pb-16">
      <main>
        <Outlet />
      </main>
      <BottomNav />
    </div>
  );
};

// --- MAIN APP COMPONENT ---
function App() {
  return (
    <AuthProvider>
        <div className="max-w-sm mx-auto min-h-screen bg-slate-50 font-sans shadow-2xl">
            <HashRouter>
                <Routes>
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                    
                    <Route element={<ProtectedRoute />}>
                        <Route element={<MainLayout />}>
                            <Route path="/" element={<HomePage />} />
                            <Route path="/tasks" element={<TaskPage />} />
                            <Route path="/profile" element={<ProfilePage />} />
                        </Route>
                        <Route path="/deposit" element={<DepositPage />} />
                        <Route path="/withdraw" element={<WithdrawPage />} />
                        <Route path="/refer" element={<ReferPage />} />
                        
                        {/* Placeholder routes for profile menu items */}
                        <Route path="/profile/info" element={<PersonalInfoPage />} />
                        <Route path="/profile/bank" element={<BankAccountPage />} />
                        <Route path="/history" element={<HistoryPage />} />
                        <Route path="/support" element={<SupportPage />} />
                    </Route>
                </Routes>
            </HashRouter>
        </div>
    </AuthProvider>
  );
}

export default App;

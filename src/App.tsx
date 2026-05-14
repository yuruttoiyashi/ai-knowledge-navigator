import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Brain,
  CheckCircle2,
  FileSearch,
  Layers3,
  Lightbulb,
  LogIn,
  LogOut,
  MessageSquareText,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserCircle,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions, googleProvider } from "./firebase";

type Category =
  | "倉庫作業"
  | "経理"
  | "IT資産"
  | "新人教育"
  | "トラブル対応"
  | "安全管理";

type Importance = "high" | "medium" | "low";

type KnowledgeItem = {
  id: string;
  title: string;
  category: Category;
  importance: Importance;
  tags: string[];
  content: string;
  updatedAt: string;
};

type KnowledgeSeed = Omit<KnowledgeItem, "id">;

type FirestoreDate = Timestamp | Date | string | null | undefined;

type KnowledgeFirestoreDoc = {
  title?: string;
  category?: Category;
  importance?: Importance;
  tags?: string[];
  content?: string;
  updatedAt?: FirestoreDate;
};

type FeedbackItem = {
  id: string;
  question: string;
  rating: "good" | "bad";
  comment: string;
  createdAt: string;
};

type FeedbackFirestoreDoc = {
  question?: string;
  rating?: "good" | "bad";
  comment?: string;
  createdAt?: FirestoreDate;
};

type AiAnswer = {
  summary: string;
  answer: string;
  evidenceTitles: string[];
  caution: string;
  nextActions: string[];
};

type RiskResult = {
  level: "high" | "medium" | "low";
  category: string;
  reason: string;
  action: string;
};

type GenerateKnowledgeAnswerRequest = {
  question: string;
};

type GenerateKnowledgeAnswerResponse = {
  summary: string;
  answer: string;
  evidenceTitles: string[];
  caution: string;
  nextActions: string[];
};

type AnalyzeKnowledgeRiskRequest = {
  inputText: string;
};

type AnalyzeKnowledgeRiskResponse = {
  level: "high" | "medium" | "low";
  category: string;
  reason: string;
  action: string;
};

const sampleKnowledgeItems: KnowledgeSeed[] = [
  {
    title: "入荷検品時の数量差異対応",
    category: "倉庫作業",
    importance: "high",
    tags: ["入荷", "検品", "数量差異", "報告"],
    content:
      "納品書と実数が一致しない場合は、再カウントを行い、差異が残る場合はリーダーへ報告する。自己判断で在庫登録を進めず、写真や納品書番号を記録する。",
    updatedAt: "2026-05-13",
  },
  {
    title: "新人向けダブルチェック手順",
    category: "新人教育",
    importance: "medium",
    tags: ["新人教育", "確認", "ミス防止"],
    content:
      "新人が作業を完了した後は、最初の2週間は必ず担当者がダブルチェックを行う。チェック項目は数量、品番、ロケーション、完了時刻とする。",
    updatedAt: "2026-05-12",
  },
  {
    title: "PC・端末貸与時の管理ルール",
    category: "IT資産",
    importance: "medium",
    tags: ["IT資産", "PC", "貸与", "棚卸"],
    content:
      "PCやタブレットを貸与する場合は、端末番号、利用者、部署、貸与日、返却予定日を記録する。紛失や退職時の未返却を防ぐため、月1回棚卸を行う。",
    updatedAt: "2026-05-10",
  },
  {
    title: "請求書処理時の確認ポイント",
    category: "経理",
    importance: "high",
    tags: ["経理", "請求書", "支払", "確認"],
    content:
      "請求書処理では、取引先名、請求金額、支払期限、振込先、消費税区分を確認する。金額差異や振込先変更がある場合は、必ず上長確認を行う。",
    updatedAt: "2026-05-09",
  },
  {
    title: "ヒヤリハット発生時の記録方法",
    category: "安全管理",
    importance: "high",
    tags: ["ヒヤリハット", "安全", "改善"],
    content:
      "ヒヤリハットが発生した場合は、発生日、場所、状況、原因、再発防止策を記録する。個人責任の追及ではなく、仕組みの改善につなげる。",
    updatedAt: "2026-05-08",
  },
];

const categoryColorMap: Record<Category, string> = {
  倉庫作業: "bg-blue-50 text-blue-700 ring-blue-100",
  経理: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  IT資産: "bg-violet-50 text-violet-700 ring-violet-100",
  新人教育: "bg-amber-50 text-amber-700 ring-amber-100",
  トラブル対応: "bg-rose-50 text-rose-700 ring-rose-100",
  安全管理: "bg-orange-50 text-orange-700 ring-orange-100",
};

const importanceLabelMap: Record<Importance, string> = {
  high: "重要",
  medium: "通常",
  low: "低",
};

const importanceClassMap: Record<Importance, string> = {
  high: "bg-rose-50 text-rose-700 ring-rose-100",
  medium: "bg-slate-100 text-slate-700 ring-slate-200",
  low: "bg-zinc-50 text-zinc-600 ring-zinc-200",
};

const sampleQuestions = [
  "検品で数量が合わない時はどうすればいい？",
  "新人の作業ミスを減らすには？",
  "PC貸与管理で注意することは？",
  "請求書の金額が違う時の対応は？",
];

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const [knowledgeItems, setKnowledgeItems] = useState<KnowledgeItem[]>([]);
  const [feedbackItems, setFeedbackItems] = useState<FeedbackItem[]>([]);

  const [activeMenu, setActiveMenu] = useState<
    "dashboard" | "knowledge" | "search" | "risk" | "feedback"
  >("dashboard");

  const [searchWord, setSearchWord] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<"all" | Category>(
    "all",
  );

  const [formTitle, setFormTitle] = useState("");
  const [formCategory, setFormCategory] = useState<Category>("倉庫作業");
  const [formImportance, setFormImportance] = useState<Importance>("medium");
  const [formTags, setFormTags] = useState("");
  const [formContent, setFormContent] = useState("");

  const [question, setQuestion] = useState(sampleQuestions[0]);
  const [aiAnswer, setAiAnswer] = useState<AiAnswer | null>(null);

  const [riskInput, setRiskInput] = useState(
    "今日は忙しくて、検品後のダブルチェックを省略した。",
  );
  const [riskResult, setRiskResult] = useState<RiskResult | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) {
      setKnowledgeItems([]);
      setFeedbackItems([]);
      setDataLoading(false);
      return;
    }

    setDataLoading(true);
    setErrorMessage("");

    const knowledgeQuery = query(
      collection(db, "users", user.uid, "knowledgeItems"),
      orderBy("updatedAt", "desc"),
    );

    const feedbackQuery = query(
      collection(db, "users", user.uid, "feedbackLogs"),
      orderBy("createdAt", "desc"),
    );

    const unsubscribeKnowledge = onSnapshot(
      knowledgeQuery,
      (snapshot) => {
        const items = snapshot.docs.map((snapshotDoc) =>
          toKnowledgeItem(snapshotDoc.id, snapshotDoc.data()),
        );

        setKnowledgeItems(items);
        setDataLoading(false);
      },
      (error) => {
        setErrorMessage(`Firestore読み込みエラー: ${error.message}`);
        setDataLoading(false);
      },
    );

    const unsubscribeFeedback = onSnapshot(
      feedbackQuery,
      (snapshot) => {
        const items = snapshot.docs.map((snapshotDoc) =>
          toFeedbackItem(snapshotDoc.id, snapshotDoc.data()),
        );

        setFeedbackItems(items);
      },
      (error) => {
        setErrorMessage(`評価ログ読み込みエラー: ${error.message}`);
      },
    );

    return () => {
      unsubscribeKnowledge();
      unsubscribeFeedback();
    };
  }, [user]);

  const filteredKnowledgeItems = useMemo(() => {
    return knowledgeItems.filter((item) => {
      const matchesCategory =
        selectedCategory === "all" || item.category === selectedCategory;

      const keyword = searchWord.trim().toLowerCase();
      const matchesKeyword =
        keyword.length === 0 ||
        item.title.toLowerCase().includes(keyword) ||
        item.content.toLowerCase().includes(keyword) ||
        item.tags.some((tag) => tag.toLowerCase().includes(keyword));

      return matchesCategory && matchesKeyword;
    });
  }, [knowledgeItems, searchWord, selectedCategory]);

  const highImportanceCount = knowledgeItems.filter(
    (item) => item.importance === "high",
  ).length;

  const categorySummary = useMemo(() => {
    const summary = knowledgeItems.reduce<Record<string, number>>((acc, item) => {
      acc[item.category] = (acc[item.category] ?? 0) + 1;
      return acc;
    }, {});

    return Object.entries(summary).sort((a, b) => b[1] - a[1]);
  }, [knowledgeItems]);

  const handleSignIn = async () => {
    try {
      setErrorMessage("");
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    }
  };

  const handleSignOut = async () => {
    try {
      setErrorMessage("");
      await signOut(auth);
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    }
  };

  const handleSeedData = async () => {
    if (!user) return;

    try {
      setActionLoading(true);
      setErrorMessage("");

      await Promise.all(
        sampleKnowledgeItems.map((item) =>
          addDoc(collection(db, "users", user.uid, "knowledgeItems"), {
            ...item,
            userId: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        ),
      );
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddKnowledge = async () => {
    if (!user) return;

    if (!formTitle.trim() || !formContent.trim()) {
      setErrorMessage("タイトルと本文を入力してください。");
      return;
    }

    try {
      setActionLoading(true);
      setErrorMessage("");

      await addDoc(collection(db, "users", user.uid, "knowledgeItems"), {
        title: formTitle.trim(),
        category: formCategory,
        importance: formImportance,
        tags: formTags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        content: formContent.trim(),
        userId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setFormTitle("");
      setFormCategory("倉庫作業");
      setFormImportance("medium");
      setFormTags("");
      setFormContent("");
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteKnowledge = async (id: string) => {
    if (!user) return;

    try {
      setActionLoading(true);
      setErrorMessage("");

      await deleteDoc(doc(db, "users", user.uid, "knowledgeItems", id));
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleAiSearch = async () => {
    if (!user) return;

    if (!question.trim()) {
      setErrorMessage("質問を入力してください。");
      return;
    }

    try {
      setAiLoading(true);
      setErrorMessage("");

      const callable = httpsCallable<
        GenerateKnowledgeAnswerRequest,
        GenerateKnowledgeAnswerResponse
      >(functions, "generateKnowledgeAnswer");

      const result = await callable({
        question: question.trim(),
      });

      setAiAnswer({
        summary: result.data.summary,
        answer: result.data.answer,
        evidenceTitles: result.data.evidenceTitles,
        caution: result.data.caution,
        nextActions: result.data.nextActions,
      });
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setAiLoading(false);
    }
  };

  const handleRiskAnalyze = async () => {
    if (!user) return;

    if (!riskInput.trim()) {
      setErrorMessage("分析するメモを入力してください。");
      return;
    }

    try {
      setAiLoading(true);
      setErrorMessage("");

      const callable = httpsCallable<
        AnalyzeKnowledgeRiskRequest,
        AnalyzeKnowledgeRiskResponse
      >(functions, "analyzeKnowledgeRisk");

      const result = await callable({
        inputText: riskInput.trim(),
      });

      setRiskResult({
        level: result.data.level,
        category: result.data.category,
        reason: result.data.reason,
        action: result.data.action,
      });
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setAiLoading(false);
    }
  };

  const addFeedback = async (rating: "good" | "bad") => {
    if (!user) return;

    if (!question.trim() || !aiAnswer) {
      setErrorMessage("AI回答を生成してから評価してください。");
      return;
    }

    try {
      setActionLoading(true);
      setErrorMessage("");

      await addDoc(collection(db, "users", user.uid, "feedbackLogs"), {
        question,
        rating,
        comment:
          rating === "good"
            ? "回答が業務判断に役立った"
            : "根拠や説明に改善が必要",
        answer: aiAnswer.answer,
        evidenceTitles: aiAnswer.evidenceTitles,
        userId: user.uid,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      setErrorMessage(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl bg-slate-950 text-white">
            <Brain size={28} />
          </div>
          <p className="text-sm font-bold text-slate-600">
            認証状態を確認しています...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-8 text-slate-950">
        <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-5xl items-center">
          <div className="grid gap-6 lg:grid-cols-[1fr_0.85fr]">
            <div className="rounded-[2rem] border border-slate-200 bg-white p-8 shadow-sm">
              <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">
                <Layers3 size={14} />
                Firebase Functions + Gemini API
              </p>
              <h1 className="text-3xl font-black tracking-tight sm:text-5xl">
                AI Knowledge Navigator
              </h1>
              <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">
                社内マニュアル・FAQ・作業手順をFirestoreに保存し、
                Firebase Functions経由でGemini APIを呼び出す、
                AIエンジニア向けポートフォリオアプリです。
              </p>

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <FeatureCard
                  icon={<BookOpen size={24} />}
                  title="Firestore保存"
                  text="ログインユーザーごとにナレッジを保存します。"
                />
                <FeatureCard
                  icon={<FileSearch size={24} />}
                  title="根拠付きAI回答"
                  text="Functions側でナレッジを取得し、Gemini APIへ渡します。"
                />
                <FeatureCard
                  icon={<ShieldCheck size={24} />}
                  title="AIリスク分析"
                  text="作業メモからリスクレベルを構造化して返します。"
                />
                <FeatureCard
                  icon={<ThumbsUp size={24} />}
                  title="評価ログ"
                  text="AI回答の改善サイクルを想定しています。"
                />
              </div>
            </div>

            <div className="rounded-[2rem] border border-slate-200 bg-white p-8 shadow-sm">
              <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-3xl bg-slate-950 text-white">
                <UserCircle size={30} />
              </div>
              <h2 className="text-2xl font-black">Googleログイン</h2>
              <p className="mt-3 text-sm leading-7 text-slate-600">
                Firestore保存とAI機能を利用するため、Googleアカウントでログインしてください。
              </p>

              {errorMessage && <ErrorBox message={errorMessage} />}

              <button
                onClick={() => void handleSignIn()}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-slate-800"
              >
                <LogIn size={18} />
                Googleでログイン
              </button>

              <div className="mt-5 rounded-3xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-black text-slate-700">
                  AI Engineer Point
                </p>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  Gemini APIキーをフロントに置かず、Firebase Functions + Secret Manager経由で扱う構成を想定しています。
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-950">
      <div className="flex min-h-screen">
        <aside className="hidden w-72 border-r border-slate-200 bg-white px-5 py-6 lg:block">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-sm">
              <Brain size={24} />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-500">
                Gemini Powered App
              </p>
              <h1 className="text-lg font-black tracking-tight">
                AI Knowledge Navigator
              </h1>
            </div>
          </div>

          <nav className="space-y-2">
            <SidebarButton
              active={activeMenu === "dashboard"}
              icon={<BarChart3 size={19} />}
              label="Dashboard"
              onClick={() => setActiveMenu("dashboard")}
            />
            <SidebarButton
              active={activeMenu === "knowledge"}
              icon={<BookOpen size={19} />}
              label="Knowledge"
              onClick={() => setActiveMenu("knowledge")}
            />
            <SidebarButton
              active={activeMenu === "search"}
              icon={<FileSearch size={19} />}
              label="AI Search"
              onClick={() => setActiveMenu("search")}
            />
            <SidebarButton
              active={activeMenu === "risk"}
              icon={<ShieldCheck size={19} />}
              label="Risk Analyzer"
              onClick={() => setActiveMenu("risk")}
            />
            <SidebarButton
              active={activeMenu === "feedback"}
              icon={<MessageSquareText size={19} />}
              label="Feedback Logs"
              onClick={() => setActiveMenu("feedback")}
            />
          </nav>

          <div className="mt-8 rounded-3xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-bold">
              <Sparkles size={17} />
              AI Engineer Point
            </div>
            <p className="text-sm leading-6 text-slate-600">
              React、Firestore、Callable Functions、Gemini APIを組み合わせた実務向けAIアプリ。
            </p>
          </div>
        </aside>

        <main className="flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <header className="mb-6 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
              <div>
                <p className="mb-2 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                  <Layers3 size={14} />
                  社内ナレッジ検索・根拠付きAI回答アプリ
                </p>
                <h2 className="text-2xl font-black tracking-tight sm:text-3xl">
                  AI Knowledge Navigator
                </h2>
                <p className="mt-2 max-w-3xl text-sm leading-7 text-slate-600">
                  社内マニュアル・FAQ・作業手順をFirestoreに保存し、
                  Firebase Functions経由でGemini APIを呼び出します。
                  根拠付きAI回答、リスク分析、評価ログを備えたポートフォリオ向けAIアプリです。
                </p>
              </div>

              <div className="flex flex-col gap-3 lg:w-[520px]">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <StatCard label="ナレッジ" value={knowledgeItems.length} />
                  <StatCard label="重要項目" value={highImportanceCount} />
                  <StatCard label="AI検索" value={12} />
                  <StatCard label="評価ログ" value={feedbackItems.length} />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-black">
                      {user.displayName ?? "ログインユーザー"}
                    </p>
                    <p className="truncate text-xs font-bold text-slate-500">
                      {user.email}
                    </p>
                  </div>
                  <button
                    onClick={() => void handleSignOut()}
                    className="flex shrink-0 items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs font-black text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-100"
                  >
                    <LogOut size={15} />
                    ログアウト
                  </button>
                </div>
              </div>
            </div>
          </header>

          {errorMessage && <ErrorBox message={errorMessage} />}

          <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-5 lg:hidden">
            <MobileButton
              active={activeMenu === "dashboard"}
              label="Dashboard"
              onClick={() => setActiveMenu("dashboard")}
            />
            <MobileButton
              active={activeMenu === "knowledge"}
              label="Knowledge"
              onClick={() => setActiveMenu("knowledge")}
            />
            <MobileButton
              active={activeMenu === "search"}
              label="AI Search"
              onClick={() => setActiveMenu("search")}
            />
            <MobileButton
              active={activeMenu === "risk"}
              label="Risk"
              onClick={() => setActiveMenu("risk")}
            />
            <MobileButton
              active={activeMenu === "feedback"}
              label="Logs"
              onClick={() => setActiveMenu("feedback")}
            />
          </div>

          {activeMenu === "dashboard" && (
            <section className="grid gap-5 xl:grid-cols-[1.25fr_0.75fr]">
              <Card>
                <SectionTitle
                  icon={<BarChart3 size={21} />}
                  title="Dashboard"
                  description="ナレッジ登録状況とAI活用状況を可視化します。"
                />

                {knowledgeItems.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-6">
                    <h3 className="text-lg font-black">
                      まだナレッジが登録されていません
                    </h3>
                    <p className="mt-2 text-sm leading-7 text-slate-600">
                      まずはサンプルデータを投入すると、AI SearchでGemini連携の動作を確認しやすくなります。
                    </p>
                    <button
                      onClick={() => void handleSeedData()}
                      disabled={actionLoading}
                      className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Plus size={18} />
                      {actionLoading ? "投入中..." : "サンプルデータを投入"}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-4 md:grid-cols-3">
                      <FeatureCard
                        icon={<FileSearch size={24} />}
                        title="Gemini AI Search"
                        text="Functions側でFirestoreのナレッジを取得し、Gemini APIに渡します。"
                      />
                      <FeatureCard
                        icon={<ShieldCheck size={24} />}
                        title="AIリスク分析"
                        text="作業メモからリスクレベル・理由・推奨対応を構造化します。"
                      />
                      <FeatureCard
                        icon={<ThumbsUp size={24} />}
                        title="評価ログ"
                        text="AI回答への評価を保存し、改善サイクルを想定します。"
                      />
                    </div>

                    <div className="mt-6">
                      <h3 className="mb-3 text-sm font-black text-slate-700">
                        カテゴリ別ナレッジ件数
                      </h3>
                      <div className="space-y-3">
                        {categorySummary.map(([category, count]) => (
                          <div key={category}>
                            <div className="mb-1 flex items-center justify-between text-sm">
                              <span className="font-bold">{category}</span>
                              <span className="text-slate-500">{count}件</span>
                            </div>
                            <div className="h-3 rounded-full bg-slate-100">
                              <div
                                className="h-3 rounded-full bg-slate-900"
                                style={{
                                  width: `${Math.max(
                                    12,
                                    (count / Math.max(knowledgeItems.length, 1)) *
                                      100,
                                  )}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </Card>

              <Card>
                <SectionTitle
                  icon={<Lightbulb size={21} />}
                  title="Portfolio Appeal"
                  description="READMEや面接で説明しやすい技術ポイントです。"
                />

                <div className="space-y-3">
                  {[
                    "Googleログインでユーザーごとのデータ管理に対応",
                    "Firestoreのサブコレクションにナレッジと評価ログを保存",
                    "Firebase Functions経由でGemini APIを安全に呼び出し",
                    "AI回答に根拠ナレッジを表示し、ハルシネーション対策を意識",
                    "AIリスク分析結果をJSONとして画面表示・保存可能な構成",
                  ].map((text) => (
                    <div
                      key={text}
                      className="flex gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3"
                    >
                      <CheckCircle2
                        className="mt-0.5 shrink-0 text-emerald-600"
                        size={18}
                      />
                      <p className="text-sm leading-6 text-slate-700">{text}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </section>
          )}

          {activeMenu === "knowledge" && (
            <section className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
              <Card>
                <SectionTitle
                  icon={<Plus size={21} />}
                  title="Knowledge Editor"
                  description="社内マニュアル・FAQ・作業手順をFirestoreへ保存します。"
                />

                <div className="space-y-4">
                  <Input
                    label="タイトル"
                    value={formTitle}
                    onChange={setFormTitle}
                    placeholder="例：入荷検品時の数量差異対応"
                  />

                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-sm font-bold text-slate-700">
                        カテゴリ
                      </span>
                      <select
                        value={formCategory}
                        onChange={(e) =>
                          setFormCategory(e.target.value as Category)
                        }
                        className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none ring-slate-900 transition focus:ring-2"
                      >
                        {Object.keys(categoryColorMap).map((category) => (
                          <option key={category}>{category}</option>
                        ))}
                      </select>
                    </label>

                    <label className="block">
                      <span className="mb-1 block text-sm font-bold text-slate-700">
                        重要度
                      </span>
                      <select
                        value={formImportance}
                        onChange={(e) =>
                          setFormImportance(e.target.value as Importance)
                        }
                        className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none ring-slate-900 transition focus:ring-2"
                      >
                        <option value="high">重要</option>
                        <option value="medium">通常</option>
                        <option value="low">低</option>
                      </select>
                    </label>
                  </div>

                  <Input
                    label="タグ"
                    value={formTags}
                    onChange={setFormTags}
                    placeholder="例：入荷, 検品, 数量差異"
                  />

                  <label className="block">
                    <span className="mb-1 block text-sm font-bold text-slate-700">
                      本文
                    </span>
                    <textarea
                      value={formContent}
                      onChange={(e) => setFormContent(e.target.value)}
                      placeholder="マニュアル本文や対応手順を入力"
                      rows={7}
                      className="w-full resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 outline-none ring-slate-900 transition focus:ring-2"
                    />
                  </label>

                  <button
                    onClick={() => void handleAddKnowledge()}
                    disabled={actionLoading}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Plus size={18} />
                    {actionLoading ? "保存中..." : "ナレッジを保存"}
                  </button>
                </div>
              </Card>

              <Card>
                <SectionTitle
                  icon={<BookOpen size={21} />}
                  title="Knowledge List"
                  description="Firestoreに保存されたナレッジを検索・管理します。"
                />

                <div className="mb-4 grid gap-3 md:grid-cols-[1fr_180px]">
                  <div className="relative">
                    <Search
                      className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                      size={18}
                    />
                    <input
                      value={searchWord}
                      onChange={(e) => setSearchWord(e.target.value)}
                      placeholder="タイトル・本文・タグで検索"
                      className="w-full rounded-2xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm outline-none ring-slate-900 transition focus:ring-2"
                    />
                  </div>

                  <select
                    value={selectedCategory}
                    onChange={(e) =>
                      setSelectedCategory(e.target.value as "all" | Category)
                    }
                    className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none ring-slate-900 transition focus:ring-2"
                  >
                    <option value="all">すべて</option>
                    {Object.keys(categoryColorMap).map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </div>

                {dataLoading ? (
                  <EmptyState
                    icon={<BookOpen size={32} />}
                    title="読み込み中"
                    text="Firestoreからナレッジを取得しています。"
                  />
                ) : filteredKnowledgeItems.length === 0 ? (
                  <EmptyState
                    icon={<BookOpen size={32} />}
                    title="ナレッジがありません"
                    text="左側のフォームから登録するか、Dashboardでサンプルデータを投入してください。"
                  />
                ) : (
                  <div className="space-y-3">
                    {filteredKnowledgeItems.map((item) => (
                      <KnowledgeCard
                        key={item.id}
                        item={item}
                        onDelete={() => void handleDeleteKnowledge(item.id)}
                      />
                    ))}
                  </div>
                )}
              </Card>
            </section>
          )}

          {activeMenu === "search" && (
            <section className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
              <Card>
                <SectionTitle
                  icon={<FileSearch size={21} />}
                  title="AI Search"
                  description="Firebase Functions経由でGemini APIを呼び出し、根拠付き回答を生成します。"
                />

                <label className="block">
                  <span className="mb-1 block text-sm font-bold text-slate-700">
                    質問
                  </span>
                  <textarea
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    rows={5}
                    className="w-full resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 outline-none ring-slate-900 transition focus:ring-2"
                  />
                </label>

                <div className="mt-4 flex flex-wrap gap-2">
                  {sampleQuestions.map((sample) => (
                    <button
                      key={sample}
                      onClick={() => setQuestion(sample)}
                      className="rounded-full border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-slate-100"
                    >
                      {sample}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => void handleAiSearch()}
                  disabled={aiLoading}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Sparkles size={18} />
                  {aiLoading ? "Geminiで生成中..." : "Geminiで根拠付き回答を生成"}
                </button>
              </Card>

              <Card>
                <SectionTitle
                  icon={<Brain size={21} />}
                  title="AI Answer"
                  description="Firestoreナレッジを参照したGemini APIの回答を表示します。"
                />

                {!aiAnswer ? (
                  <EmptyState
                    icon={<FileSearch size={32} />}
                    title="まだAI回答はありません"
                    text="質問を入力して、GeminiによるAI回答を生成してください。"
                  />
                ) : (
                  <div className="space-y-4">
                    <ResultBlock title="Summary" text={aiAnswer.summary} />
                    <ResultBlock title="Answer" text={aiAnswer.answer} />

                    <div className="rounded-3xl border border-blue-100 bg-blue-50 p-4">
                      <p className="mb-3 flex items-center gap-2 text-sm font-black text-blue-800">
                        <BookOpen size={18} />
                        参照した根拠ナレッジ
                      </p>

                      {aiAnswer.evidenceTitles.length === 0 ? (
                        <p className="text-sm leading-6 text-blue-900">
                          参照できるナレッジがありません。
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {aiAnswer.evidenceTitles.map((title) => (
                            <div
                              key={title}
                              className="rounded-2xl bg-white px-4 py-3 text-sm font-bold text-slate-700"
                            >
                              {title}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="rounded-3xl border border-amber-100 bg-amber-50 p-4">
                      <p className="mb-2 flex items-center gap-2 text-sm font-black text-amber-800">
                        <AlertTriangle size={18} />
                        注意
                      </p>
                      <p className="text-sm leading-7 text-amber-900">
                        {aiAnswer.caution}
                      </p>
                    </div>

                    <div className="rounded-3xl border border-slate-200 bg-white p-4">
                      <p className="mb-3 text-sm font-black text-slate-700">
                        次に取るべき行動
                      </p>
                      <div className="space-y-2">
                        {aiAnswer.nextActions.map((action) => (
                          <div key={action} className="flex items-center gap-2">
                            <CheckCircle2
                              size={17}
                              className="text-emerald-600"
                            />
                            <span className="text-sm text-slate-700">
                              {action}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex gap-3">
                      <button
                        onClick={() => void addFeedback("good")}
                        disabled={actionLoading}
                        className="flex flex-1 items-center justify-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-black text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <ThumbsUp size={18} />
                        役に立った
                      </button>
                      <button
                        onClick={() => void addFeedback("bad")}
                        disabled={actionLoading}
                        className="flex flex-1 items-center justify-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-black text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <ThumbsDown size={18} />
                        改善が必要
                      </button>
                    </div>
                  </div>
                )}
              </Card>
            </section>
          )}

          {activeMenu === "risk" && (
            <section className="grid gap-5 xl:grid-cols-[0.9fr_1.1fr]">
              <Card>
                <SectionTitle
                  icon={<ShieldCheck size={21} />}
                  title="Risk Analyzer"
                  description="Firebase Functions経由でGemini APIを呼び出し、作業メモのリスクを分析します。"
                />

                <label className="block">
                  <span className="mb-1 block text-sm font-bold text-slate-700">
                    作業メモ・相談内容
                  </span>
                  <textarea
                    value={riskInput}
                    onChange={(e) => setRiskInput(e.target.value)}
                    rows={8}
                    className="w-full resize-none rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-6 outline-none ring-slate-900 transition focus:ring-2"
                  />
                </label>

                <button
                  onClick={() => void handleRiskAnalyze()}
                  disabled={aiLoading}
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-slate-950 px-4 py-3 text-sm font-black text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Sparkles size={18} />
                  {aiLoading ? "Geminiで分析中..." : "Geminiでリスク分析"}
                </button>
              </Card>

              <Card>
                <SectionTitle
                  icon={<AlertTriangle size={21} />}
                  title="Risk Result"
                  description="Gemini APIの構造化出力を想定した分析結果です。"
                />

                {!riskResult ? (
                  <EmptyState
                    icon={<ShieldCheck size={32} />}
                    title="まだ分析結果はありません"
                    text="作業メモを入力してリスク分析してください。"
                  />
                ) : (
                  <div className="space-y-4">
                    <div
                      className={`rounded-3xl border p-5 ${
                        riskResult.level === "high"
                          ? "border-rose-200 bg-rose-50"
                          : riskResult.level === "medium"
                            ? "border-amber-200 bg-amber-50"
                            : "border-emerald-200 bg-emerald-50"
                      }`}
                    >
                      <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">
                        Risk Level
                      </p>
                      <p className="text-3xl font-black">
                        {riskResult.level === "high"
                          ? "高リスク"
                          : riskResult.level === "medium"
                            ? "中リスク"
                            : "低リスク"}
                      </p>
                    </div>

                    <ResultBlock title="カテゴリ" text={riskResult.category} />
                    <ResultBlock title="理由" text={riskResult.reason} />
                    <ResultBlock title="推奨対応" text={riskResult.action} />

                    <div className="rounded-3xl border border-slate-200 bg-slate-50 p-4">
                      <p className="mb-2 text-sm font-black text-slate-700">
                        JSON出力イメージ
                      </p>
                      <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-2xl bg-slate-950 p-4 text-xs leading-6 text-slate-50">
                        {JSON.stringify(
                          {
                            riskLevel: riskResult.level,
                            category: riskResult.category,
                            reason: riskResult.reason,
                            recommendedAction: riskResult.action,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </div>
                  </div>
                )}
              </Card>
            </section>
          )}

          {activeMenu === "feedback" && (
            <Card>
              <SectionTitle
                icon={<MessageSquareText size={21} />}
                title="Feedback Logs"
                description="AI回答の評価ログをFirestoreに保存し、品質改善につなげます。"
              />

              {feedbackItems.length === 0 ? (
                <EmptyState
                  icon={<MessageSquareText size={32} />}
                  title="評価ログがありません"
                  text="AI Searchで回答を生成し、役に立った・改善が必要を押すと保存されます。"
                />
              ) : (
                <div className="space-y-3">
                  {feedbackItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-3xl border border-slate-200 bg-white p-4"
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-black ring-1 ${
                            item.rating === "good"
                              ? "bg-emerald-50 text-emerald-700 ring-emerald-100"
                              : "bg-rose-50 text-rose-700 ring-rose-100"
                          }`}
                        >
                          {item.rating === "good" ? (
                            <ThumbsUp size={14} />
                          ) : (
                            <ThumbsDown size={14} />
                          )}
                          {item.rating === "good"
                            ? "役に立った"
                            : "改善が必要"}
                        </span>
                        <span className="text-xs font-bold text-slate-400">
                          {item.createdAt}
                        </span>
                      </div>
                      <p className="mb-2 text-sm font-black text-slate-800">
                        {item.question}
                      </p>
                      <p className="text-sm leading-6 text-slate-600">
                        {item.comment}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}

function toKnowledgeItem(id: string, data: unknown): KnowledgeItem {
  const raw = data as KnowledgeFirestoreDoc;

  return {
    id,
    title: raw.title ?? "無題のナレッジ",
    category: normalizeCategory(raw.category),
    importance: normalizeImportance(raw.importance),
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    content: raw.content ?? "",
    updatedAt: formatFirestoreDate(raw.updatedAt),
  };
}

function toFeedbackItem(id: string, data: unknown): FeedbackItem {
  const raw = data as FeedbackFirestoreDoc;

  return {
    id,
    question: raw.question ?? "質問なし",
    rating: raw.rating === "bad" ? "bad" : "good",
    comment: raw.comment ?? "",
    createdAt: formatFirestoreDate(raw.createdAt),
  };
}

function normalizeCategory(value: unknown): Category {
  const categories: Category[] = [
    "倉庫作業",
    "経理",
    "IT資産",
    "新人教育",
    "トラブル対応",
    "安全管理",
  ];

  return categories.includes(value as Category) ? (value as Category) : "倉庫作業";
}

function normalizeImportance(value: unknown): Importance {
  const importances: Importance[] = ["high", "medium", "low"];

  return importances.includes(value as Importance)
    ? (value as Importance)
    : "medium";
}

function formatFirestoreDate(value: FirestoreDate): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString().slice(0, 10);
  }

  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  if (typeof value === "string" && value.length > 0) {
    return value.slice(0, 10);
  }

  return new Date().toISOString().slice(0, 10);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return "予期しないエラーが発生しました。";
}

function SidebarButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm font-black transition ${
        active
          ? "bg-slate-950 text-white shadow-sm"
          : "text-slate-600 hover:bg-slate-100 hover:text-slate-950"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function MobileButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-2xl px-3 py-3 text-sm font-black transition ${
        active
          ? "bg-slate-950 text-white"
          : "border border-slate-200 bg-white text-slate-600"
      }`}
    >
      {label}
    </button>
  );
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <p className="text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-black">{value}</p>
    </div>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      {children}
    </div>
  );
}

function SectionTitle({
  icon,
  title,
  description,
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-100 text-slate-800">
        {icon}
      </div>
      <div>
        <h2 className="text-lg font-black tracking-tight">{title}</h2>
        <p className="mt-1 text-sm leading-6 text-slate-500">{description}</p>
      </div>
    </div>
  );
}

function FeatureCard({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-slate-50 p-4">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-slate-900 shadow-sm">
        {icon}
      </div>
      <h3 className="mb-2 font-black">{title}</h3>
      <p className="text-sm leading-6 text-slate-600">{text}</p>
    </div>
  );
}

function KnowledgeCard({
  item,
  onDelete,
}: {
  item: KnowledgeItem;
  onDelete: () => void;
}) {
  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-4 transition hover:-translate-y-0.5 hover:shadow-sm">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span
          className={`rounded-full px-3 py-1 text-xs font-black ring-1 ${
            categoryColorMap[item.category]
          }`}
        >
          {item.category}
        </span>
        <span
          className={`rounded-full px-3 py-1 text-xs font-black ring-1 ${
            importanceClassMap[item.importance]
          }`}
        >
          {importanceLabelMap[item.importance]}
        </span>
        <span className="ml-auto text-xs font-bold text-slate-400">
          更新日：{item.updatedAt}
        </span>
      </div>

      <h3 className="mb-2 text-base font-black text-slate-900">{item.title}</h3>
      <p className="mb-3 text-sm leading-7 text-slate-600">{item.content}</p>

      <div className="flex flex-wrap items-center gap-2">
        {item.tags.map((tag) => (
          <span
            key={tag}
            className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600"
          >
            #{tag}
          </span>
        ))}

        <button
          onClick={onDelete}
          className="ml-auto inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-black text-rose-600 transition hover:bg-rose-50"
        >
          <Trash2 size={14} />
          削除
        </button>
      </div>
    </article>
  );
}

function Input({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-bold text-slate-700">
        {label}
      </span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none ring-slate-900 transition focus:ring-2"
      />
    </label>
  );
}

function EmptyState({
  icon,
  title,
  text,
}: {
  icon: ReactNode;
  title: string;
  text: string;
}) {
  return (
    <div className="flex min-h-[320px] flex-col items-center justify-center rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
      <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-white text-slate-500 shadow-sm">
        {icon}
      </div>
      <h3 className="mb-2 text-lg font-black">{title}</h3>
      <p className="max-w-sm text-sm leading-6 text-slate-500">{text}</p>
    </div>
  );
}

function ResultBlock({ title, text }: { title: string; text: string }) {
  return (
    <div className="max-w-full rounded-3xl border border-slate-200 bg-white p-4">
      <p className="mb-2 text-xs font-black uppercase tracking-wide text-slate-500">
        {title}
      </p>
      <p className="break-words text-sm leading-7 text-slate-700">{text}</p>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div className="mb-5 rounded-3xl border border-rose-200 bg-rose-50 p-4">
      <p className="flex items-center gap-2 text-sm font-black text-rose-700">
        <AlertTriangle size={18} />
        エラー
      </p>
      <p className="mt-2 text-sm leading-6 text-rose-700">{message}</p>
    </div>
  );
}

export default App;
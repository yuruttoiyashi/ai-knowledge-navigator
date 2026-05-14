import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import { GoogleGenAI } from "@google/genai";

initializeApp();

const db = getFirestore();
const GEMINI_API_KEY = defineSecret("GEMINI_API_KEY");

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
};

type GenerateKnowledgeAnswerRequest = {
  question?: string;
};

type GenerateKnowledgeAnswerResponse = {
  summary: string;
  answer: string;
  evidenceTitles: string[];
  caution: string;
  nextActions: string[];
};

type AnalyzeRiskRequest = {
  inputText?: string;
};

type AnalyzeRiskResponse = {
  level: "high" | "medium" | "low";
  category: string;
  reason: string;
  action: string;
};

const REGION = "asia-northeast1";
const MODEL_NAME = "gemini-2.5-flash";

export const generateKnowledgeAnswer = onCall(
  {
    region: REGION,
    secrets: [GEMINI_API_KEY],
    timeoutSeconds: 60,
    memory: "512MiB",
    cors: true,
  },
  async (request): Promise<GenerateKnowledgeAnswerResponse> => {
    const uid = request.auth?.uid;

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "ログインユーザーのみAI検索を利用できます。",
      );
    }

    const question = normalizeText(
      (request.data as GenerateKnowledgeAnswerRequest).question,
    );

    if (!question) {
      throw new HttpsError("invalid-argument", "質問を入力してください。");
    }

    if (question.length > 1000) {
      throw new HttpsError(
        "invalid-argument",
        "質問は1000文字以内で入力してください。",
      );
    }

    const knowledgeItems = await fetchKnowledgeItems(uid);

    if (knowledgeItems.length === 0) {
      return {
        summary: "参照できるナレッジがまだ登録されていません。",
        answer:
          "まずはKnowledge画面から社内マニュアル・FAQ・作業手順を登録してください。RAG構成では、AI回答の根拠となるナレッジが重要です。",
        evidenceTitles: [],
        caution:
          "この回答は登録済みナレッジを参照していません。業務利用では、必ず根拠となる情報を登録してからAI検索を行ってください。",
        nextActions: [
          "Knowledge画面でナレッジを登録する",
          "カテゴリとタグを設定する",
          "再度AI Searchで質問する",
        ],
      };
    }

    const relatedItems = pickRelatedKnowledge(question, knowledgeItems, 5);

    const prompt = buildKnowledgePrompt(question, relatedItems);

    const ai = new GoogleGenAI({
      apiKey: GEMINI_API_KEY.value(),
    });

    const answerSchema = {
      type: "object",
      properties: {
        summary: {
          type: "string",
        },
        answer: {
          type: "string",
        },
        caution: {
          type: "string",
        },
        nextActions: {
          type: "array",
          items: {
            type: "string",
          },
        },
      },
      required: ["summary", "answer", "caution", "nextActions"],
    };

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: answerSchema as any,
        systemInstruction:
          "あなたは企業内ナレッジ検索AIです。登録済みナレッジだけを根拠に、業務で使いやすく安全な回答を日本語で返してください。根拠にない内容は断定しないでください。",
      },
    });

    const parsed = parseJsonSafely<{
      summary?: string;
      answer?: string;
      caution?: string;
      nextActions?: string[];
    }>(response.text ?? "");

    const result: GenerateKnowledgeAnswerResponse = {
      summary:
        parsed.summary ??
        "登録済みナレッジを参照し、質問に対する要点を整理しました。",
      answer:
        parsed.answer ??
        "AI回答の生成に成功しましたが、回答本文の整形に失敗しました。参照ナレッジを確認してください。",
      evidenceTitles: relatedItems.map((item) => item.title),
      caution:
        parsed.caution ??
        "AI回答は補助情報です。重要な判断は必ず担当者または上長が確認してください。",
      nextActions:
        Array.isArray(parsed.nextActions) && parsed.nextActions.length > 0
          ? parsed.nextActions
          : ["関連ナレッジを確認する", "必要に応じて担当者へ確認する"],
    };

    await db.collection("users").doc(uid).collection("aiSearchLogs").add({
      question,
      answer: result.answer,
      summary: result.summary,
      evidenceTitles: result.evidenceTitles,
      relatedKnowledgeIds: relatedItems.map((item) => item.id),
      model: MODEL_NAME,
      createdAt: FieldValue.serverTimestamp(),
    });

    return result;
  },
);

export const analyzeKnowledgeRisk = onCall(
  {
    region: REGION,
    secrets: [GEMINI_API_KEY],
    timeoutSeconds: 60,
    memory: "512MiB",
    cors: true,
  },
  async (request): Promise<AnalyzeRiskResponse> => {
    const uid = request.auth?.uid;

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "ログインユーザーのみリスク分析を利用できます。",
      );
    }

    const inputText = normalizeText((request.data as AnalyzeRiskRequest).inputText);

    if (!inputText) {
      throw new HttpsError("invalid-argument", "分析するメモを入力してください。");
    }

    if (inputText.length > 1500) {
      throw new HttpsError(
        "invalid-argument",
        "分析メモは1500文字以内で入力してください。",
      );
    }

    const prompt = `
以下の作業メモ・相談内容を、業務リスクの観点で分析してください。

# 入力
${inputText}

# 出力条件
必ずJSONのみで返してください。
- level: "high" | "medium" | "low"
- category: リスクカテゴリ
- reason: 判断理由
- action: 推奨対応

# 判断観点
- 誤出荷
- 在庫差異
- 請求ミス
- セキュリティ
- 教育不足
- 作業手順の不備
- 安全管理
- 報告漏れ
`;

    const ai = new GoogleGenAI({
      apiKey: GEMINI_API_KEY.value(),
    });

    const riskSchema = {
      type: "object",
      properties: {
        level: {
          type: "string",
          enum: ["high", "medium", "low"],
        },
        category: {
          type: "string",
        },
        reason: {
          type: "string",
        },
        action: {
          type: "string",
        },
      },
      required: ["level", "category", "reason", "action"],
    };

    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: riskSchema as any,
        systemInstruction:
          "あなたは業務改善・リスク管理に強いAIアシスタントです。入力文をもとに、過度に断定せず、実務で使えるリスク分析を日本語で返してください。",
      },
    });

    const parsed = parseJsonSafely<Partial<AnalyzeRiskResponse>>(
      response.text ?? "",
    );

    const result: AnalyzeRiskResponse = {
      level: normalizeRiskLevel(parsed.level),
      category: parsed.category ?? "業務リスク",
      reason:
        parsed.reason ??
        "入力内容から、作業手順や確認工程に関するリスクがある可能性があります。",
      action:
        parsed.action ??
        "内容を記録し、必要に応じて担当者または上長に確認してください。",
    };

    await db.collection("users").doc(uid).collection("riskAnalyses").add({
      inputText,
      ...result,
      model: MODEL_NAME,
      createdAt: FieldValue.serverTimestamp(),
    });

    return result;
  },
);

async function fetchKnowledgeItems(uid: string): Promise<KnowledgeItem[]> {
  const snapshot = await db
    .collection("users")
    .doc(uid)
    .collection("knowledgeItems")
    .limit(50)
    .get();

  return snapshot.docs.map((docSnapshot) => {
    const data = docSnapshot.data();

    return {
      id: docSnapshot.id,
      title: normalizeText(data.title) || "無題のナレッジ",
      category: normalizeCategory(data.category),
      importance: normalizeImportance(data.importance),
      tags: Array.isArray(data.tags)
        ? data.tags.map((tag) => String(tag)).filter(Boolean)
        : [],
      content: normalizeText(data.content),
    };
  });
}

function pickRelatedKnowledge(
  question: string,
  items: KnowledgeItem[],
  limit: number,
): KnowledgeItem[] {
  const normalizedQuestion = question.toLowerCase();

  return items
    .map((item) => {
      const titleScore = includesScore(normalizedQuestion, item.title, 3);
      const categoryScore = includesScore(normalizedQuestion, item.category, 2);
      const tagScore = item.tags.reduce(
        (sum, tag) => sum + includesScore(normalizedQuestion, tag, 2),
        0,
      );
      const contentScore = item.content
        .split(/[、。\n\s]/)
        .filter((word) => word.trim().length >= 2)
        .reduce(
          (sum, word) => sum + includesScore(normalizedQuestion, word, 1),
          0,
        );

      const importanceScore =
        item.importance === "high" ? 1.5 : item.importance === "medium" ? 0.5 : 0;

      return {
        item,
        score: titleScore + categoryScore + tagScore + contentScore + importanceScore,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.item);
}

function buildKnowledgePrompt(
  question: string,
  relatedItems: KnowledgeItem[],
): string {
  const knowledgeText = relatedItems
    .map((item, index) => {
      return `
[${index + 1}]
タイトル: ${item.title}
カテゴリ: ${item.category}
重要度: ${item.importance}
タグ: ${item.tags.join(", ")}
本文:
${item.content}
`;
    })
    .join("\n---\n");

  return `
以下の社内ナレッジだけを根拠に、ユーザーの質問へ回答してください。

# ユーザー質問
${question}

# 参照ナレッジ
${knowledgeText}

# 出力条件
必ずJSONのみで返してください。

{
  "summary": "回答の要約",
  "answer": "具体的な回答",
  "caution": "注意点。根拠が不足する場合は不足していると書く",
  "nextActions": ["次に取るべき行動1", "次に取るべき行動2"]
}

# 重要ルール
- 参照ナレッジにない内容は断定しない
- 実務で使えるように簡潔かつ具体的に書く
- 新人にも分かる表現にする
- 必要に応じて上長確認・記録・再発防止を促す
`;
}

function includesScore(source: string, target: string, score: number): number {
  const normalizedTarget = target.toLowerCase().trim();

  if (!normalizedTarget) {
    return 0;
  }

  return source.includes(normalizedTarget) ? score : 0;
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }

  return value.trim();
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

function normalizeRiskLevel(value: unknown): "high" | "medium" | "low" {
  if (value === "high" || value === "medium" || value === "low") {
    return value;
  }

  return "medium";
}

function parseJsonSafely<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    const match = text.match(/\{[\s\S]*\}/);

    if (!match) {
      return {} as T;
    }

    try {
      return JSON.parse(match[0]) as T;
    } catch {
      return {} as T;
    }
  }
}
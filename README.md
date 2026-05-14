# AI Knowledge Navigator

社内マニュアル・FAQ・作業手順を登録し、Firebase Functions 経由で Gemini API を呼び出して、根拠付きAI回答とリスク分析を行う業務支援アプリです。

単純なAIチャットではなく、登録済みナレッジを参照した回答、参照元の表示、作業メモのリスク分析、評価ログ保存まで実装し、実務利用を想定したAIアプリとして制作しました。

---

## 公開URL

https://ai-knowledge-navigator-blush.vercel.app/

## GitHub

https://github.com/yuruttoiyashi/ai-knowledge-navigator

---

## 制作目的

企業内でよく発生する「マニュアルが探しにくい」「新人が判断に迷う」「作業メモやヒヤリハットのリスク整理が属人化する」といった課題を想定し、社内ナレッジをAIで活用する業務支援アプリとして制作しました。

AIの回答をそのまま表示するだけではなく、Firestoreに登録されたナレッジをFunctions側で取得し、Gemini APIへ渡すことで、根拠付きの回答を生成する構成にしています。

---

## 主な機能

### Googleログイン

Firebase Authentication を使用し、Googleアカウントでログインできます。

### ナレッジ管理

社内マニュアル、FAQ、作業手順などを登録できます。

登録項目：

- タイトル
- カテゴリ
- 重要度
- タグ
- 本文

データは Cloud Firestore に保存されます。

### AI Search

登録済みナレッジをもとに、Gemini API が質問に回答します。

回答には以下を表示します。

- 回答要約
- 具体的な回答
- 参照した根拠ナレッジ
- 注意点
- 次に取るべき行動

### Risk Analyzer

作業メモや相談内容を入力すると、Gemini API がリスク分析を行います。

出力内容：

- リスクレベル
- リスクカテゴリ
- 判断理由
- 推奨対応

AIの出力をJSON形式でも表示し、構造化データとして扱えるようにしています。

### Feedback Logs

AI回答に対して「役に立った」「改善が必要」の評価を保存できます。  
AI回答の品質改善サイクルを想定した機能です。

---

## 技術スタック

### Frontend

- React
- Vite
- TypeScript
- Tailwind CSS
- lucide-react

### Backend / Cloud

- Firebase Authentication
- Cloud Firestore
- Firebase Functions 2nd Gen
- Secret Manager
- Cloud Run
- Gemini API

### Hosting

- Vercel

---

## AI連携の構成

Gemini APIキーをフロントエンドに配置せず、Firebase Functions 2nd Gen と Secret Manager を利用して安全に管理しています。

```txt
React / Vite
↓
Firebase Authentication
↓
Callable Functions
↓
Firebase Functions 2nd Gen
↓
Secret Manager から Gemini API Key を取得
↓
Cloud Firestore からナレッジ取得
↓
Gemini API で回答生成
↓
React に結果表示

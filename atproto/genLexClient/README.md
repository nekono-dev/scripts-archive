# genLexClient

このスクリプトは、AtprotoのLexicon仕様に基づいてクライアントコードを生成します。
Cloudflare Workersなどの環境で動作するように外部依存関係を持ちません。

# Archived reason

実際は、Cloudflare Workers上でもlex-cliで生成されたコードは動作したため、このスクリプトは不要となりました。

# Generate Code

1. 依存関係のインストール

```bash
npm install
```

2. クライアントコードの生成

```bash
npm run lexgen
```

このコマンドは、`./dist`ディレクトリにクライアントコードを生成します。
利用方法はpackage.jsonを参照してください。

# Usage

recordについてはZodスキーマが生成されます。
procedureやqueryについてはxrpcクライアント関数が生成されます。

以下は lexcon/com/example/test に基づく `createTest` procedureを呼び出す例です。

```ts
import { createTest } from "./dist/com/example/createTest"
import { ComExampleTestMainSchema } from "./dist/com/example/test"

const inputTest = { text: "Hello, world!" }
const validateRecord = ComExampleTestMainSchema.safeParse(inputTest)
if (!validateRecord.success) {
  console.error("Invalid record:", validateRecord.error)
  process.exit(1)
}

const response = await createTest("baseUrl ex: https://bsky.social", {
  repo: "test structure",
  collection: "com.example.test",
  test: validateRecord.data,
})
console.log("Create test response:", response)
process.exit(0)
```

注意: 本スクリプトはクライアントサイドのコードのみを生成します。
createTestのサーバサイド実装は存在しないため、実際は動作しません。

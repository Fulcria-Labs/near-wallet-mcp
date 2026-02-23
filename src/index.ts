#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import * as nearAPI from "near-api-js";

const { connect, keyStores, utils } = nearAPI;

// Configuration
const NETWORK_ID = process.env.NEAR_NETWORK || "mainnet";
const NODE_URL = process.env.NEAR_NODE_URL ||
  (NETWORK_ID === "mainnet"
    ? "https://rpc.mainnet.near.org"
    : "https://rpc.testnet.near.org");

// Helper to format yoctoNEAR to NEAR
function formatNear(yoctoNear: string): string {
  return utils.format.formatNearAmount(yoctoNear, 4);
}

// Helper to parse NEAR to yoctoNEAR
function parseNear(near: string): string {
  return utils.format.parseNearAmount(near)!;
}

// Create NEAR connection
async function getNearConnection() {
  const keyStore = new keyStores.InMemoryKeyStore();
  const config = {
    networkId: NETWORK_ID,
    keyStore,
    nodeUrl: NODE_URL,
  };
  return await connect(config);
}

// RPC helper for direct calls
async function rpcCall(method: string, params: any): Promise<any> {
  const response = await fetch(NODE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "1",
      method,
      params,
    }),
  });
  const data = (await response.json()) as { error?: { message?: string }; result?: any };
  if (data.error) {
    throw new Error(data.error.message || JSON.stringify(data.error));
  }
  return data.result;
}

// Tool definitions
const TOOLS = [
  {
    name: "get_account_balance",
    description: "Get the NEAR balance of an account including available, staked, and storage-locked amounts",
    inputSchema: {
      type: "object" as const,
      properties: {
        account_id: { type: "string", description: "NEAR account ID (e.g., 'alice.near')" },
      },
      required: ["account_id"],
    },
  },
  {
    name: "get_account_info",
    description: "Get detailed account information including code hash, storage usage, and block height",
    inputSchema: {
      type: "object" as const,
      properties: {
        account_id: { type: "string", description: "NEAR account ID" },
      },
      required: ["account_id"],
    },
  },
  {
    name: "get_transaction_status",
    description: "Get the status and details of a NEAR transaction by its hash",
    inputSchema: {
      type: "object" as const,
      properties: {
        tx_hash: { type: "string", description: "Transaction hash" },
        sender_id: { type: "string", description: "Account ID of the transaction sender" },
      },
      required: ["tx_hash", "sender_id"],
    },
  },
  {
    name: "get_access_keys",
    description: "List all access keys for an account (both full access and function call keys)",
    inputSchema: {
      type: "object" as const,
      properties: {
        account_id: { type: "string", description: "NEAR account ID" },
      },
      required: ["account_id"],
    },
  },
  {
    name: "view_contract_method",
    description: "Call a view (read-only) method on a NEAR smart contract. No gas required.",
    inputSchema: {
      type: "object" as const,
      properties: {
        contract_id: { type: "string", description: "Contract account ID" },
        method_name: { type: "string", description: "View method name to call" },
        args: { type: "object", description: "Arguments to pass (JSON object)", default: {} },
      },
      required: ["contract_id", "method_name"],
    },
  },
  {
    name: "get_block_info",
    description: "Get information about a specific block or the latest block",
    inputSchema: {
      type: "object" as const,
      properties: {
        block_id: { type: "string", description: "Block hash or height (omit for latest)" },
      },
    },
  },
  {
    name: "get_validators",
    description: "Get current validator set with stake amounts and status",
    inputSchema: {
      type: "object" as const,
      properties: {
        epoch_id: { type: "string", description: "Epoch ID (omit for current)" },
      },
    },
  },
  {
    name: "get_gas_price",
    description: "Get the current gas price on NEAR network",
    inputSchema: {
      type: "object" as const,
      properties: {},
    },
  },
  {
    name: "get_protocol_config",
    description: "Get NEAR protocol configuration including runtime and economics parameters",
    inputSchema: {
      type: "object" as const,
      properties: {},
    },
  },
  {
    name: "get_ft_balance",
    description: "Get fungible token (FT/NEP-141) balance for an account on a specific token contract",
    inputSchema: {
      type: "object" as const,
      properties: {
        token_contract: { type: "string", description: "Token contract ID (e.g., 'wrap.near', 'usdt.tether-token.near')" },
        account_id: { type: "string", description: "Account to check balance for" },
      },
      required: ["token_contract", "account_id"],
    },
  },
  {
    name: "get_ft_metadata",
    description: "Get metadata for a fungible token (name, symbol, decimals, icon)",
    inputSchema: {
      type: "object" as const,
      properties: {
        token_contract: { type: "string", description: "Token contract ID" },
      },
      required: ["token_contract"],
    },
  },
  {
    name: "get_staking_info",
    description: "Get staking pool information and staked balance for an account",
    inputSchema: {
      type: "object" as const,
      properties: {
        pool_id: { type: "string", description: "Staking pool contract ID (e.g., 'astro-stakers.poolv1.near')" },
        account_id: { type: "string", description: "Account to check staked balance for" },
      },
      required: ["pool_id", "account_id"],
    },
  },
  {
    name: "near_explorer_url",
    description: "Generate NEAR Explorer URL for an account, transaction, or block",
    inputSchema: {
      type: "object" as const,
      properties: {
        type: { type: "string", enum: ["account", "transaction", "block"], description: "Type of entity" },
        id: { type: "string", description: "Account ID, transaction hash, or block hash/height" },
      },
      required: ["type", "id"],
    },
  },
];

// Tool handlers
async function handleTool(name: string, args: any): Promise<string> {
  switch (name) {
    case "get_account_balance": {
      const result = await rpcCall("query", {
        request_type: "view_account",
        finality: "final",
        account_id: args.account_id,
      });
      const available = formatNear(result.amount);
      const locked = formatNear(result.locked);
      const storageUsage = result.storage_usage;
      const storageCost = formatNear((BigInt(result.storage_usage) * BigInt("10000000000000000000")).toString());

      return JSON.stringify({
        account_id: args.account_id,
        balance: {
          total: formatNear((BigInt(result.amount) + BigInt(result.locked)).toString()),
          available,
          locked_for_staking: locked,
          storage_cost_estimate: storageCost,
        },
        storage_usage_bytes: storageUsage,
        block_height: result.block_height,
      }, null, 2);
    }

    case "get_account_info": {
      const result = await rpcCall("query", {
        request_type: "view_account",
        finality: "final",
        account_id: args.account_id,
      });
      return JSON.stringify({
        account_id: args.account_id,
        amount: formatNear(result.amount),
        locked: formatNear(result.locked),
        code_hash: result.code_hash,
        storage_usage: result.storage_usage,
        storage_paid_at: result.storage_paid_at,
        block_height: result.block_height,
        has_contract: result.code_hash !== "11111111111111111111111111111111",
      }, null, 2);
    }

    case "get_transaction_status": {
      const result = await rpcCall("tx", [args.tx_hash, args.sender_id]);
      const outcome = result.transaction_outcome;
      const receipts = result.receipts_outcome;

      return JSON.stringify({
        tx_hash: args.tx_hash,
        signer: result.transaction.signer_id,
        receiver: result.transaction.receiver_id,
        status: outcome.outcome.status,
        gas_burnt: outcome.outcome.gas_burnt,
        tokens_burnt: formatNear(outcome.outcome.tokens_burnt),
        actions: result.transaction.actions,
        receipts_count: receipts.length,
        block_hash: outcome.block_hash,
        explorer_url: `https://nearblocks.io/txns/${args.tx_hash}`,
      }, null, 2);
    }

    case "get_access_keys": {
      const result = await rpcCall("query", {
        request_type: "view_access_key_list",
        finality: "final",
        account_id: args.account_id,
      });
      const keys = result.keys.map((k: any) => ({
        public_key: k.public_key,
        access_key: {
          nonce: k.access_key.nonce,
          permission: k.access_key.permission === "FullAccess"
            ? "FullAccess"
            : {
                type: "FunctionCall",
                receiver_id: k.access_key.permission.FunctionCall?.receiver_id,
                method_names: k.access_key.permission.FunctionCall?.method_names,
                allowance: k.access_key.permission.FunctionCall?.allowance
                  ? formatNear(k.access_key.permission.FunctionCall.allowance) + " NEAR"
                  : "Unlimited",
              },
        },
      }));
      return JSON.stringify({
        account_id: args.account_id,
        keys_count: keys.length,
        full_access_keys: keys.filter((k: any) => k.access_key.permission === "FullAccess").length,
        function_call_keys: keys.filter((k: any) => k.access_key.permission !== "FullAccess").length,
        keys,
      }, null, 2);
    }

    case "view_contract_method": {
      const argsBase64 = Buffer.from(JSON.stringify(args.args || {})).toString("base64");
      const result = await rpcCall("query", {
        request_type: "call_function",
        finality: "final",
        account_id: args.contract_id,
        method_name: args.method_name,
        args_base64: argsBase64,
      });
      const decoded = JSON.parse(Buffer.from(result.result).toString());
      return JSON.stringify({
        contract: args.contract_id,
        method: args.method_name,
        result: decoded,
        block_height: result.block_height,
      }, null, 2);
    }

    case "get_block_info": {
      const params = args.block_id
        ? { block_id: isNaN(Number(args.block_id)) ? args.block_id : Number(args.block_id) }
        : { finality: "final" };
      const result = await rpcCall("block", params);
      return JSON.stringify({
        height: result.header.height,
        hash: result.header.hash,
        prev_hash: result.header.prev_hash,
        timestamp: new Date(Number(result.header.timestamp) / 1e6).toISOString(),
        gas_price: result.header.gas_price,
        total_supply: formatNear(result.header.total_supply),
        chunks_count: result.chunks.length,
        validator: result.header.author || "unknown",
      }, null, 2);
    }

    case "get_validators": {
      const params = args.epoch_id ? [args.epoch_id] : [null];
      const result = await rpcCall("validators", params);
      const validators = result.current_validators?.slice(0, 20).map((v: any) => ({
        account_id: v.account_id,
        stake: formatNear(v.stake),
        is_slashed: v.is_slashed,
        num_produced_blocks: v.num_produced_blocks,
        num_expected_blocks: v.num_expected_blocks,
      }));
      return JSON.stringify({
        epoch_height: result.epoch_height,
        epoch_start_height: result.epoch_start_height,
        total_validators: result.current_validators?.length,
        showing: Math.min(20, result.current_validators?.length || 0),
        validators,
      }, null, 2);
    }

    case "get_gas_price": {
      const result = await rpcCall("gas_price", [null]);
      return JSON.stringify({
        gas_price_yoctoNear: result.gas_price,
        gas_price_near: formatNear(result.gas_price),
        note: "Gas price per unit of gas in yoctoNEAR",
      }, null, 2);
    }

    case "get_protocol_config": {
      const result = await rpcCall("EXPERIMENTAL_protocol_config", { finality: "final" });
      return JSON.stringify({
        protocol_version: result.protocol_version,
        chain_id: result.chain_id,
        genesis_height: result.genesis_height,
        epoch_length: result.epoch_length,
        min_gas_price: result.min_gas_price,
        max_gas_price: result.max_gas_price,
        storage_amount_per_byte: result.runtime_config?.storage_amount_per_byte,
        transaction_costs: {
          action_receipt_creation: result.runtime_config?.transaction_costs?.action_receipt_creation_config,
        },
      }, null, 2);
    }

    case "get_ft_balance": {
      const argsBase64 = Buffer.from(JSON.stringify({ account_id: args.account_id })).toString("base64");
      const result = await rpcCall("query", {
        request_type: "call_function",
        finality: "final",
        account_id: args.token_contract,
        method_name: "ft_balance_of",
        args_base64: argsBase64,
      });
      const balance = JSON.parse(Buffer.from(result.result).toString());

      // Try to get metadata for formatting
      let metadata: any = null;
      try {
        const metaResult = await rpcCall("query", {
          request_type: "call_function",
          finality: "final",
          account_id: args.token_contract,
          method_name: "ft_metadata",
          args_base64: Buffer.from("{}").toString("base64"),
        });
        metadata = JSON.parse(Buffer.from(metaResult.result).toString());
      } catch {}

      const decimals = metadata?.decimals || 0;
      const formatted = decimals > 0
        ? (Number(balance) / Math.pow(10, decimals)).toFixed(Math.min(decimals, 6))
        : balance;

      return JSON.stringify({
        account_id: args.account_id,
        token_contract: args.token_contract,
        balance_raw: balance,
        balance_formatted: formatted,
        symbol: metadata?.symbol || "unknown",
        decimals: metadata?.decimals,
      }, null, 2);
    }

    case "get_ft_metadata": {
      const argsBase64 = Buffer.from("{}").toString("base64");
      const result = await rpcCall("query", {
        request_type: "call_function",
        finality: "final",
        account_id: args.token_contract,
        method_name: "ft_metadata",
        args_base64: argsBase64,
      });
      const metadata = JSON.parse(Buffer.from(result.result).toString());
      return JSON.stringify({
        token_contract: args.token_contract,
        ...metadata,
      }, null, 2);
    }

    case "get_staking_info": {
      const accountBalance = await rpcCall("query", {
        request_type: "call_function",
        finality: "final",
        account_id: args.pool_id,
        method_name: "get_account_staked_balance",
        args_base64: Buffer.from(JSON.stringify({ account_id: args.account_id })).toString("base64"),
      });
      const stakedBalance = JSON.parse(Buffer.from(accountBalance.result).toString());

      const unstaked = await rpcCall("query", {
        request_type: "call_function",
        finality: "final",
        account_id: args.pool_id,
        method_name: "get_account_unstaked_balance",
        args_base64: Buffer.from(JSON.stringify({ account_id: args.account_id })).toString("base64"),
      });
      const unstakedBalance = JSON.parse(Buffer.from(unstaked.result).toString());

      let canWithdraw = false;
      try {
        const withdrawResult = await rpcCall("query", {
          request_type: "call_function",
          finality: "final",
          account_id: args.pool_id,
          method_name: "is_account_unstaked_balance_available",
          args_base64: Buffer.from(JSON.stringify({ account_id: args.account_id })).toString("base64"),
        });
        canWithdraw = JSON.parse(Buffer.from(withdrawResult.result).toString());
      } catch {}

      return JSON.stringify({
        pool_id: args.pool_id,
        account_id: args.account_id,
        staked_balance: formatNear(stakedBalance),
        unstaked_balance: formatNear(unstakedBalance),
        can_withdraw: canWithdraw,
        total: formatNear((BigInt(stakedBalance) + BigInt(unstakedBalance)).toString()),
      }, null, 2);
    }

    case "near_explorer_url": {
      const base = NETWORK_ID === "mainnet" ? "https://nearblocks.io" : "https://testnet.nearblocks.io";
      let url: string;
      switch (args.type) {
        case "account":
          url = `${base}/address/${args.id}`;
          break;
        case "transaction":
          url = `${base}/txns/${args.id}`;
          break;
        case "block":
          url = `${base}/blocks/${args.id}`;
          break;
        default:
          throw new Error(`Unknown type: ${args.type}`);
      }
      return JSON.stringify({ url, network: NETWORK_ID }, null, 2);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Main server setup
async function main() {
  const server = new Server(
    {
      name: "near-wallet-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    }
  );

  // List tools
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));

  // Handle tool calls
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
      const result = await handleTool(name, args || {});
      return {
        content: [{ type: "text", text: result }],
      };
    } catch (error: any) {
      return {
        content: [{ type: "text", text: `Error: ${error.message}` }],
        isError: true,
      };
    }
  });

  // Resources - expose network info
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: "near://network/info",
        name: "NEAR Network Info",
        description: `Current NEAR ${NETWORK_ID} network information`,
        mimeType: "application/json",
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri === "near://network/info") {
      return {
        contents: [
          {
            uri: "near://network/info",
            mimeType: "application/json",
            text: JSON.stringify({
              network: NETWORK_ID,
              rpc_url: NODE_URL,
              explorer: NETWORK_ID === "mainnet" ? "https://nearblocks.io" : "https://testnet.nearblocks.io",
            }, null, 2),
          },
        ],
      };
    }
    throw new Error(`Resource not found: ${request.params.uri}`);
  });

  // Start server
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("NEAR Wallet MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});

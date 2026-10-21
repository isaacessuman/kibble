#!/usr/bin/env bash
# Dry-run 1-Click quote: 1 USDC on Base -> wNEAR delivered to the pets contract with a pet_id message.
# No API key needed. Returns a quote only; no money moves. Validated 21 Oct 2026 (API returned 500 that day; retry).
DL=$(date -u -v+15M +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || date -u -d '+15 min' +%Y-%m-%dT%H:%M:%SZ)
curl -s https://1click.chaindefuser.com/v0/quote -H 'Content-Type: application/json' -d "{
  \"dry\": true,
  \"swapType\": \"EXACT_INPUT\",
  \"originAsset\": \"nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near\",
  \"destinationAsset\": \"nep141:wrap.near\",
  \"amount\": \"1000000\",
  \"depositType\": \"ORIGIN_CHAIN\",
  \"recipientType\": \"DESTINATION_CHAIN\",
  \"refundType\": \"ORIGIN_CHAIN\",
  \"recipient\": \"${PETS_CONTRACT:-pets.kibble.near}\",
  \"refundTo\": \"${REFUND_TO:-0x4bbeEB066eD09B7AEd07bF39EEe0460DFa261520}\",
  \"slippageTolerance\": 100,
  \"deadline\": \"$DL\",
  \"referral\": \"kibble\",
  \"appFees\": [{\"recipient\": \"${TREASURY:-kibble.near}\", \"fee\": 200}],
  \"customRecipientMsg\": \"{\\\"pet_id\\\":\\\"42\\\"}\"
}" | python3 -m json.tool

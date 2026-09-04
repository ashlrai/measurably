#!/usr/bin/env bash

set -euo pipefail

mode="${1:-}"
previous="${2:-}"
staged="${3:-}"
apex="${4:-}"
www="${5:-}"
project_alias="${6:-}"
request_type="${7:-}"
request_status="${8:-}"
request_target="${9:-}"
request_freshness="${10:-}"
expected_request_target="${11:-}"

for value in "$mode" "$previous" "$staged" "$apex" "$www" "$project_alias"; do
  test -n "$value" || {
    echo "invalid" >&2
    exit 2
  }
done

case "$mode" in
  reconcile)
    if { [ "$apex" != "$previous" ] && [ "$apex" != "$staged" ]; } ||
      { [ "$www" != "$previous" ] && [ "$www" != "$staged" ]; } ||
      { [ "$project_alias" != "$previous" ] && [ "$project_alias" != "$staged" ]; }; then
      echo "concurrent_change"
      exit 0
    fi
    if [ "$request_freshness" != "fresh" ]; then
      echo "awaiting"
      exit 0
    fi
    if [ "$request_type" != "promote" ] || [ "$request_target" != "$expected_request_target" ]; then
      echo "concurrent_change"
      exit 0
    fi
    case "$request_status" in
      pending | in-progress)
        if { [ "$apex" = "$previous" ] || [ "$apex" = "$staged" ]; } &&
          { [ "$www" = "$previous" ] || [ "$www" = "$staged" ]; } &&
          { [ "$project_alias" = "$previous" ] || [ "$project_alias" = "$staged" ]; }; then
          echo "pending"
        else
          echo "unknown"
        fi
        ;;
      succeeded)
        if [ "$apex" = "$staged" ] && [ "$www" = "$staged" ] && [ "$project_alias" = "$staged" ]; then
          echo "promoted"
        else
          echo "promoted_unverified"
        fi
        ;;
      failed | skipped)
        if [ "$apex" = "$previous" ] && [ "$www" = "$previous" ] && [ "$project_alias" = "$previous" ]; then
          echo "not_promoted"
        else
          echo "promoted_unverified"
        fi
        ;;
      *) echo "unknown" ;;
    esac
    ;;
  rollback)
    if [ "$apex" = "$previous" ] && [ "$www" = "$previous" ] && [ "$project_alias" = "$previous" ]; then
      echo "not_required"
    elif { [ "$apex" = "$previous" ] || [ "$apex" = "$staged" ]; } &&
      { [ "$www" = "$previous" ] || [ "$www" = "$staged" ]; } &&
      { [ "$project_alias" = "$previous" ] || [ "$project_alias" = "$staged" ]; }; then
      echo "allowed"
    else
      echo "refuse_concurrent_change"
    fi
    ;;
  restore)
    if { [ "$apex" != "$previous" ] && [ "$apex" != "$staged" ]; } ||
      { [ "$www" != "$previous" ] && [ "$www" != "$staged" ]; } ||
      { [ "$project_alias" != "$previous" ] && [ "$project_alias" != "$staged" ]; }; then
      echo "concurrent_change"
      exit 0
    fi
    if [ "$request_freshness" != "fresh" ]; then
      echo "awaiting"
      exit 0
    fi
    if [ "$request_type" != "promote" ] || [ "$request_target" != "$expected_request_target" ]; then
      echo "concurrent_change"
      exit 0
    fi
    case "$request_status" in
      pending | in-progress)
        if { [ "$apex" = "$previous" ] || [ "$apex" = "$staged" ]; } &&
          { [ "$www" = "$previous" ] || [ "$www" = "$staged" ]; } &&
          { [ "$project_alias" = "$previous" ] || [ "$project_alias" = "$staged" ]; }; then
          echo "pending"
        else
          echo "unknown"
        fi
        ;;
      succeeded | skipped)
        if [ "$apex" = "$previous" ] && [ "$www" = "$previous" ] && [ "$project_alias" = "$previous" ]; then
          echo "restored"
        else
          echo "unknown"
        fi
        ;;
      failed) echo "failed" ;;
      *) echo "unknown" ;;
    esac
    ;;
  *)
    echo "invalid" >&2
    exit 2
    ;;
esac

-- Migration 34 hardens update_subscription_plan with an empty search path.
-- PostgreSQL carries that path into the BEFORE UPDATE trigger, whose function
-- predates the hardened RPC and references subscription_periods unqualified.
-- Give the trigger its own stable table-resolution context so every caller,
-- including a search-path-empty RPC, records history the same way.

alter function public.tokenburn_subscription_period_sync()
  set search_path = public;

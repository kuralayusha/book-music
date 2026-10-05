"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";
import { refreshPendingCosts } from "@/lib/ai/tracked";

export async function refreshCosts() {
  const { user } = await requireUser();
  await refreshPendingCosts(user.id);
  revalidatePath("/logs");
}

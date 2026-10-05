"use client";

import { useEffect } from "react";
import { saveProgress } from "./actions";

export function SaveProgress({ bookId, sceneIdx }: { bookId: string; sceneIdx: number }) {
  useEffect(() => {
    saveProgress(bookId, sceneIdx);
  }, [bookId, sceneIdx]);
  return null;
}

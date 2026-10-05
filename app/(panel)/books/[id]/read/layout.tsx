import { AudioProvider } from "@/components/reader/AudioProvider";

export default function ReadLayout({ children }: LayoutProps<"/books/[id]/read">) {
  return <AudioProvider>{children}</AudioProvider>;
}

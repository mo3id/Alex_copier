import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Cairo } from "next/font/google";
import "./globals.css";
import { I18nProvider } from "@/i18n/context";
import { BackgroundTasksProvider } from "@/components/BackgroundTasksProvider";
import { getBackgroundTasksEnabled } from "@/lib/background-tasks";
import ArabicFormValidation from "@/components/ArabicFormValidation";
import BuildFreshnessGuard from "@/components/BuildFreshnessGuard";
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

const cairo = Cairo({ subsets: ["arabic", "latin"] });

const dictionaries = { ar, en };

/**
 * The language the user picked, read on the server.
 *
 * The choice lives in localStorage for the client dictionary, and the provider
 * writes it to a cookie as well so the server can render the document title,
 * the description and the html lang/dir in that language before anything is
 * painted. Without a cookie the app is Arabic, which is the default everywhere
 * else too.
 */
async function readLocale(): Promise<"ar" | "en"> {
  const store = await cookies();
  return store.get("locale")?.value === "en" ? "en" : "ar";
}

export async function generateMetadata(): Promise<Metadata> {
  const dict = dictionaries[await readLocale()];
  return {
    title: dict.shell.appTitle,
    description: dict.shell.appDescription,
    icons: {
      icon: "/favicon.svg",
    },
  };
}

const buildId =
  (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA ?? "").trim() ||
  process.env.NEXT_PUBLIC_BUILD_TIME ||
  "dev";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const backgroundTasksEnabled = await getBackgroundTasksEnabled();
  const locale = await readLocale();
  return (
    <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var l=localStorage.getItem('locale');if(l==='en'){document.documentElement.dir='ltr';document.documentElement.lang='en'}else if(l==='ar'){document.documentElement.dir='rtl';document.documentElement.lang='ar'}}catch(e){/* storage can be blocked; the server-rendered direction stands */}})()`,
          }}
        />
      </head>
      <body className={cairo.className} suppressHydrationWarning>
          <BackgroundTasksProvider initialEnabled={backgroundTasksEnabled}>
            <I18nProvider>
              <BuildFreshnessGuard build={buildId} />
              <ArabicFormValidation />
              {children}
            </I18nProvider>
          </BackgroundTasksProvider>
      </body>
    </html>
  );
}

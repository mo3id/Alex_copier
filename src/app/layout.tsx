import type { Metadata } from "next";
import { Cairo } from "next/font/google";
import "./globals.css";
import { I18nProvider } from "@/i18n/context";
import { BackgroundTasksProvider } from "@/components/BackgroundTasksProvider";
import { getBackgroundTasksEnabled } from "@/lib/background-tasks";
import { SessionProvider } from "next-auth/react";
import ArabicFormValidation from "@/components/ArabicFormValidation";

const cairo = Cairo({ subsets: ["arabic", "latin"] });

export const metadata: Metadata = {
  title: "اليكس كوبير - نظام ERP",
  description: "نظام إدارة مبيعات الآلات وخدمات الصيانة - اليكس كوبير",
  icons: {
    icon: "/favicon.svg",
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const backgroundTasksEnabled = await getBackgroundTasksEnabled();
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var l=localStorage.getItem('locale');if(l==='en'){document.documentElement.dir='ltr';document.documentElement.lang='en'}else if(l==='ar'){document.documentElement.dir='rtl';document.documentElement.lang='ar'}}catch(e){}})()`,
          }}
        />
      </head>
      <body className={cairo.className} suppressHydrationWarning>
        <SessionProvider>
          <BackgroundTasksProvider initialEnabled={backgroundTasksEnabled}>
            <I18nProvider>
              <ArabicFormValidation />
              {children}
            </I18nProvider>
          </BackgroundTasksProvider>
        </SessionProvider>
      </body>
    </html>
  );
}

"use client";

import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { LayoutDashboard, Settings, BarChart3, LogOut, Upload, ShieldCheck, ArrowLeftRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function Navigation() {
	const router = useRouter();
	const pathname = usePathname();

	const handleLogout = async () => {
		await supabase.auth.signOut();
		router.push("/signin");
	};

	const navItems = [
		{ href: "/transactions", label: "Transactions", icon: LayoutDashboard },
		{ href: "/import", label: "Import", icon: Upload },
		{ href: "/setup", label: "Setup", icon: Settings },
		{ href: "/reports", label: "Reports", icon: BarChart3 },
		{ href: "/audit", label: "Audit", icon: ShieldCheck },
		{ href: "/transfers", label: "Transfers", icon: ArrowLeftRight },
	];

	return (
		<nav className="border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
			<div className="container mx-auto px-4">
				<div className="flex h-16 items-center justify-between">
					<div className="flex items-center gap-8">
						<button
							type="button"
							onClick={() => router.push("/transactions")}
							className="text-xl font-bold tracking-tight lowercase cursor-pointer select-none"
							aria-label="Khaata home">
							khaata<span className="text-emerald-500">.</span>
						</button>
						<div className="flex items-center gap-1">
							{navItems.map((item) => {
								const Icon = item.icon;
								const isActive = pathname === item.href;
								return (
									<Button
										key={item.href}
										variant={isActive ? "default" : "ghost"}
										onClick={() => router.push(item.href)}
										className={cn("flex items-center gap-2", isActive && "bg-primary text-primary-foreground")}>
										<Icon className="h-4 w-4" />
										{item.label}
									</Button>
								);
							})}
						</div>
					</div>
					<Button variant="outline" onClick={handleLogout} className="flex items-center gap-2">
						<LogOut className="h-4 w-4" />
						Logout
					</Button>
				</div>
			</div>
		</nav>
	);
}

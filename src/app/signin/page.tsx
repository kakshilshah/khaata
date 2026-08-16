"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";

// Sign in form schema
const signInSchema = z.object({
	email: z.string().email("Please enter a valid email address"),
	password: z.string().min(6, "Password must be at least 6 characters"),
});

// Sign up form schema
const signUpSchema = z
	.object({
		email: z.string().email("Please enter a valid email address"),
		password: z.string().min(6, "Password must be at least 6 characters"),
		confirmPassword: z.string().min(6, "Password must be at least 6 characters"),
	})
	.refine((data) => data.password === data.confirmPassword, {
		message: "Passwords don't match",
		path: ["confirmPassword"],
	});

type SignInFormValues = z.infer<typeof signInSchema>;
type SignUpFormValues = z.infer<typeof signUpSchema>;

// Optional demo mode: when both env vars are set at build time, the sign-in form
// is prefilled with a shared demo account and a banner is shown. Self-hosters who
// leave these unset get the normal empty form — no effect.
const DEMO_EMAIL = process.env.NEXT_PUBLIC_DEMO_EMAIL ?? "";
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? "";
const DEMO_MODE = Boolean(DEMO_EMAIL && DEMO_PASSWORD);

export default function SignInPage() {
	const router = useRouter();
	const [isSignUp, setIsSignUp] = useState(false);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [success, setSuccess] = useState<string | null>(null);

	// Sign in form
	const signInForm = useForm<SignInFormValues>({
		resolver: zodResolver(signInSchema),
		defaultValues: {
			email: DEMO_EMAIL,
			password: DEMO_PASSWORD,
		},
	});

	// Sign up form
	const signUpForm = useForm<SignUpFormValues>({
		resolver: zodResolver(signUpSchema),
		defaultValues: {
			email: "",
			password: "",
			confirmPassword: "",
		},
	});

	const onSignIn = async (values: SignInFormValues) => {
		setLoading(true);
		setError(null);
		setSuccess(null);

		try {
			const { data, error: signInError } = await supabase.auth.signInWithPassword({
				email: values.email,
				password: values.password,
			});

			if (signInError) {
				setError(signInError.message);
				return;
			}

			if (data.user) {
				setSuccess("Signed in successfully!");
				// Redirect to transactions page after a brief delay
				setTimeout(() => {
					router.push("/transactions");
				}, 1000);
			}
		} catch (err: any) {
			setError(err.message || "An unexpected error occurred");
		} finally {
			setLoading(false);
		}
	};

	const onSignUp = async (values: SignUpFormValues) => {
		setLoading(true);
		setError(null);
		setSuccess(null);

		try {
			console.log("Attempting to sign up user:", values.email);

			const { data, error: signUpError } = await supabase.auth.signUp({
				email: values.email,
				password: values.password,
			});

			console.log("Sign up response:", { data, error: signUpError });

			if (signUpError) {
				console.error("Sign up error:", signUpError);
				let errorMessage = signUpError.message || "Failed to create account.";

				// Provide more helpful error messages
				if (signUpError.message?.includes("fetch") || signUpError.message?.includes("Load failed")) {
					errorMessage =
						"Cannot connect to Supabase. Please check:\n1. Your internet connection\n2. Supabase URL and keys in .env.local\n3. Supabase project is running";
				}

				setError(errorMessage);
				setLoading(false);
				return;
			}

			if (data.user) {
				setSuccess("Account created successfully! Please check your email to verify your account.");
				// Redirect to transactions page after sign up
				setTimeout(() => {
					router.push("/transactions");
				}, 2000);
			} else {
				setError("Account creation failed. Please try again.");
			}
		} catch (err: any) {
			console.error("Sign up exception:", err);
			let errorMessage = "Failed to create account.";

			if (err.message?.includes("fetch") || err.message?.includes("Load failed")) {
				errorMessage =
					"Cannot connect to Supabase. Please check:\n1. Your .env.local file has NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY\n2. Your internet connection\n3. Restart the dev server after updating .env.local";
			} else {
				errorMessage = err.message || err.toString() || errorMessage;
			}

			setError(errorMessage);
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="min-h-screen bg-background flex items-center justify-center p-8">
			<div className="w-full max-w-md">
				<Card>
					<CardHeader>
						<CardTitle>{isSignUp ? "Create Account" : "Sign In"}</CardTitle>
						<CardDescription>
							{isSignUp ? "Create a new account to get started with Khaata" : "Sign in to your account to continue"}
						</CardDescription>
					</CardHeader>
					<CardContent>
						{DEMO_MODE && !isSignUp && (
							<div className="mb-4 rounded-md border border-blue-500/40 bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-300">
								<p className="font-medium">Demo instance</p>
								<p className="mt-1 text-xs">
									The login is prefilled with a shared demo account (synthetic data, resets periodically). Just click{" "}
									<strong>Sign In</strong> — or sign up your own account to start fresh.
								</p>
							</div>
						)}

						{error && <div className="mb-4 rounded-md p-4 bg-destructive/10 text-destructive whitespace-pre-line">{error}</div>}

						{success && <div className="mb-4 rounded-md p-4 bg-green-500/10 text-green-500">{success}</div>}

						{isSignUp ? (
							<Form {...signUpForm} key="signup">
								<form onSubmit={signUpForm.handleSubmit(onSignUp)} className="space-y-4">
									<FormField
										control={signUpForm.control}
										name="email"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Email</FormLabel>
												<FormControl>
													<Input type="email" placeholder="you@example.com" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>

									<FormField
										control={signUpForm.control}
										name="password"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Password</FormLabel>
												<FormControl>
													<Input type="password" placeholder="••••••••" {...field} />
												</FormControl>
												<FormDescription>Must be at least 6 characters</FormDescription>
												<FormMessage />
											</FormItem>
										)}
									/>

									<FormField
										control={signUpForm.control}
										name="confirmPassword"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Confirm Password</FormLabel>
												<FormControl>
													<Input type="password" placeholder="••••••••" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>

									<Button type="submit" disabled={loading} className="w-full">
										{loading ? "Creating..." : "Create Account"}
									</Button>
								</form>
							</Form>
						) : (
							<Form {...signInForm} key="signin">
								<form onSubmit={signInForm.handleSubmit(onSignIn)} className="space-y-4">
									<FormField
										control={signInForm.control}
										name="email"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Email</FormLabel>
												<FormControl>
													<Input type="email" placeholder="you@example.com" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>

									<FormField
										control={signInForm.control}
										name="password"
										render={({ field }) => (
											<FormItem>
												<FormLabel>Password</FormLabel>
												<FormControl>
													<Input type="password" placeholder="••••••••" {...field} />
												</FormControl>
												<FormMessage />
											</FormItem>
										)}
									/>

									<Button type="submit" disabled={loading} className="w-full">
										{loading ? "Signing in..." : "Sign In"}
									</Button>
								</form>
							</Form>
						)}

						<div className="mt-4 text-center text-sm">
							{isSignUp ? (
								<>
									Already have an account?{" "}
									<button
										type="button"
										onClick={() => {
											setIsSignUp(false);
											setError(null);
											setSuccess(null);
											signUpForm.reset();
										}}
										className="text-primary hover:underline">
										Sign in
									</button>
								</>
							) : (
								<>
									Don't have an account?{" "}
									<button
										type="button"
										onClick={() => {
											setIsSignUp(true);
											setError(null);
											setSuccess(null);
											signInForm.reset();
										}}
										className="text-primary hover:underline">
										Sign up
									</button>
								</>
							)}
						</div>
					</CardContent>
				</Card>
			</div>
		</div>
	);
}

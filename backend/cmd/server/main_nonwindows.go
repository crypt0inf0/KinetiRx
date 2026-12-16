//go:build !windows

package main

func isRunningAsWindowsService() bool { return false }

func runWindowsService() error { return nil }

func initPlatformLogging() func() { return func() {} }

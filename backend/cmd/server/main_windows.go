//go:build windows

package main

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows/svc"
)

func isRunningAsWindowsService() bool {
	isService, err := svc.IsWindowsService()
	if err != nil {
		log.Printf("service: could not determine Windows service status: %v", err)
		return false
	}
	return isService
}

func runWindowsService() error {
	return svc.Run("KinetiRxBackend", &kinetiRxService{})
}

func initPlatformLogging() func() {
	programData := os.Getenv("ProgramData")
	if programData == "" {
		return func() {}
	}

	logDir := filepath.Join(programData, "KinetiRx", "logs")
	if err := os.MkdirAll(logDir, 0o750); err != nil {
		log.Printf("service: could not create log directory: %v", err)
		return func() {}
	}
	file, err := os.OpenFile(filepath.Join(logDir, "backend.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o640)
	if err != nil {
		log.Printf("service: could not open log file: %v", err)
		return func() {}
	}
	log.SetOutput(file)
	return func() {
		if err := file.Close(); err != nil {
			log.Printf("service: could not close log file: %v", err)
		}
	}
}

type kinetiRxService struct{}

func (*kinetiRxService) Execute(_ []string, requests <-chan svc.ChangeRequest, statuses chan<- svc.Status) (bool, uint32) {
	status := svc.Status{State: svc.StartPending}
	statuses <- status

	ctx, cancel := context.WithCancel(context.Background())
	finished := make(chan struct{})
	go func() {
		runServer(ctx)
		close(finished)
	}()

	status = svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	statuses <- status

	for {
		select {
		case <-finished:
			statuses <- svc.Status{State: svc.Stopped}
			return false, 0
		case request, ok := <-requests:
			if !ok {
				cancel()
				<-finished
				statuses <- svc.Status{State: svc.Stopped}
				return false, 0
			}
			switch request.Cmd {
			case svc.Interrogate:
				statuses <- status
			case svc.Stop, svc.Shutdown:
				cancel()
				statuses <- svc.Status{State: svc.StopPending}
				<-finished
				statuses <- svc.Status{State: svc.Stopped}
				return false, 0
			default:
				log.Printf("service: unsupported control request %d", request.Cmd)
			}
		}
	}
}

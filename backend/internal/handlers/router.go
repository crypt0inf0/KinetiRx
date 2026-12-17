package handlers

import (
	"time"

	"github.com/gin-gonic/gin"

	"kinetirx/backend/internal/middleware"
	"kinetirx/backend/internal/models"
)

// RegisterRoutes wires every route on the given Gin engine. GET /api/health
// is the only route reachable without a JWT; every other route requires
// Authenticate, and most additionally require a specific tab permission via
// RequirePermission (admins always pass). This is real server-side
// authorization — the frontend's permission-gated UI is only a convenience
// on top of this, never a substitute for it.
func RegisterRoutes(r *gin.Engine, d *Deps) {
	r.GET("/api/health", d.Health)

	// Login and first-run setup are unauthenticated by nature, which makes
	// them the routes most exposed to brute-force/credential-stuffing —
	// rate-limit them per IP on top of the generic-error-message defense
	// already in Login.
	loginLimit := middleware.RateLimit(10, time.Minute)
	setupLimit := middleware.RateLimit(5, time.Minute)

	api := r.Group("/api")
	api.POST("/auth/login", loginLimit, d.Login)
	api.GET("/auth/setup-status", d.SetupStatus)
	api.POST("/auth/setup", setupLimit, d.Setup)

	// Live-sync SSE feed — verifies its own token (query param, since
	// EventSource can't set headers) rather than using the Authenticate
	// middleware; see EventsStream's doc comment.
	api.GET("/events/stream", d.EventsStream)

	authed := api.Group("")
	authed.Use(middleware.Authenticate(d.Tokens))
	{
		authed.GET("/auth/me", d.Me)
		authed.PUT("/auth/password", middleware.RateLimit(10, time.Minute), d.ChangePassword)

		// Medicines / inventory
		inv := authed.Group("/medicines")
		inv.Use(middleware.RequirePermission(models.TabType("inventory")))
		{
			inv.GET("", d.ListMedicines)
			inv.GET("/:id", d.GetMedicine)
			inv.POST("", d.CreateMedicine)
			inv.PUT("/:id", d.UpdateMedicine)
			inv.DELETE("/:id", d.DeleteMedicine)
		}

		// Medicine groups (managed picklist for medicines.group)
		medGroups := authed.Group("/medicine-groups")
		medGroups.Use(middleware.RequirePermission(models.TabType("inventory")))
		{
			medGroups.GET("", d.ListMedicineGroups)
			medGroups.GET("/:id", d.GetMedicineGroup)
			medGroups.POST("", d.CreateMedicineGroup)
			medGroups.PUT("/:id", d.UpdateMedicineGroup)
			medGroups.DELETE("/:id", d.DeleteMedicineGroup)
		}

		// Medicine pack types (managed inventory picklist)
		packTypes := authed.Group("/medicine-pack-types")
		packTypes.Use(middleware.RequirePermission(models.TabType("inventory")))
		{
			packTypes.GET("", d.ListMedicinePackTypes)
			packTypes.GET("/:id", d.GetMedicinePackType)
			packTypes.POST("", d.CreateMedicinePackType)
			packTypes.PUT("/:id", d.UpdateMedicinePackType)
			packTypes.DELETE("/:id", d.DeleteMedicinePackType)
		}

		// Patients
		authed.GET(
			"/patients/next-id",
			middleware.RequireAnyPermission(models.TabType("patients"), models.TabType("pos")),
			d.NextPatientID,
		)
		pat := authed.Group("/patients")
		pat.Use(middleware.RequirePermission(models.TabType("patients")))
		{
			pat.GET("", d.ListPatients)
			pat.GET("/:id", d.GetPatient)
			pat.POST("", d.CreatePatient)
			pat.PUT("/:id", d.UpdatePatient)
			pat.DELETE("/:id", d.DeletePatient)
		}

		// Shared doctor profiles are readable by authenticated staff for use
		// in POS/patient workflows; directory changes require doctors access.
		authed.GET("/doctors", d.ListDoctors)
		authed.GET("/doctors/:id", d.GetDoctor)
		doctors := authed.Group("/doctors")
		doctors.Use(middleware.RequirePermission(models.TabType("doctors")))
		{
			doctors.POST("", d.CreateDoctor)
			doctors.PUT("/:id", d.UpdateDoctor)
			doctors.DELETE("/:id", d.DeleteDoctor)
		}

		// Due-khata (patient credit ledger)
		due := authed.Group("/due-khata")
		due.Use(middleware.RequirePermission(models.TabType("due-khata")))
		{
			due.GET("", d.ListPatientsDue)
			due.GET("/:id", d.GetPatientDue)
			due.POST("", d.CreatePatientDue)
			due.PUT("/:id", d.UpdatePatientDue)
			due.DELETE("/:id", d.DeletePatientDue)
		}

		// Sales (POS invoices) — append-mostly: list/get/create only
		sales := authed.Group("/sales")
		{
			sales.GET("", middleware.RequireAnyPermission(models.TabType("daily-sales"), models.TabType("pos")), d.ListSales)
			sales.GET("/:id", middleware.RequireAnyPermission(models.TabType("daily-sales"), models.TabType("pos")), d.GetSale)
			sales.POST("", middleware.RequirePermission(models.TabType("pos")), d.CreateSale)
		}

		dueBills := authed.Group("")
		dueBills.Use(middleware.RequireAnyPermission(models.TabType("pos"), models.TabType("due-khata")))
		{
			dueBills.GET("/due-bills", d.ListDueBills)
			dueBills.POST("/due-payments", d.CreateDuePayment)
		}

		// Expenses
		exp := authed.Group("/expenses")
		exp.Use(middleware.RequirePermission(models.TabType("expenses")))
		{
			exp.GET("", d.ListExpenses)
			exp.GET("/:id", d.GetExpense)
			exp.POST("", d.CreateExpense)
			exp.PUT("/:id", d.UpdateExpense)
			exp.DELETE("/:id", d.DeleteExpense)
		}

		// Needed medicine orders
		nm := authed.Group("/needed-meds")
		nm.Use(middleware.RequirePermission(models.TabType("medicine-orders")))
		{
			nm.GET("", d.ListNeededMeds)
			nm.GET("/:id", d.GetNeededMed)
			nm.POST("", d.CreateNeededMed)
			nm.PUT("/:id", d.UpdateNeededMed)
			nm.DELETE("/:id", d.DeleteNeededMed)
		}

		// OPD visits
		opd := authed.Group("/opd-visits")
		opd.Use(middleware.RequirePermission(models.TabType("opd")))
		{
			opd.GET("", d.ListOPDVisits)
			opd.GET("/:id", d.GetOPDVisit)
			opd.POST("", d.CreateOPDVisit)
			opd.PUT("/:id", d.UpdateOPDVisit)
			opd.DELETE("/:id", d.DeleteOPDVisit)
		}

		// Distributors directory
		dist := authed.Group("/distributors")
		dist.Use(middleware.RequirePermission(models.TabType("inventory")))
		{
			dist.GET("", d.ListDistributors)
			dist.GET("/:id", d.GetDistributor)
			dist.POST("", d.CreateDistributor)
			dist.PUT("/:id", d.UpdateDistributor)
			dist.DELETE("/:id", d.DeleteDistributor)
		}

		// Marketing campaigns (business development)
		camp := authed.Group("/marketing-campaigns")
		camp.Use(middleware.RequirePermission(models.TabType("business-dev")))
		{
			camp.GET("", d.ListCampaigns)
			camp.GET("/:id", d.GetCampaign)
			camp.POST("", d.CreateCampaign)
			camp.PUT("/:id", d.UpdateCampaign)
			camp.DELETE("/:id", d.DeleteCampaign)
		}

		// Worksheet tasks (business development)
		tasks := authed.Group("/worksheet-tasks")
		tasks.Use(middleware.RequirePermission(models.TabType("business-dev")))
		{
			tasks.GET("", d.ListTasks)
			tasks.GET("/:id", d.GetTask)
			tasks.POST("", d.CreateTask)
			tasks.PUT("/:id", d.UpdateTask)
			tasks.DELETE("/:id", d.DeleteTask)
		}

		// Employees — admin only for all mutations, employee-mgmt permission to view
		emp := authed.Group("/employees")
		{
			emp.GET("", middleware.RequirePermission(models.TabType("employee-mgmt")), d.ListEmployees)
			emp.GET("/:id", middleware.RequirePermission(models.TabType("employee-mgmt")), d.GetEmployee)
			emp.POST("", middleware.RequireAdmin(), d.CreateEmployee)
			emp.PUT("/:id", middleware.RequireAdmin(), d.UpdateEmployee)
			emp.DELETE("/:id", middleware.RequireAdmin(), d.DeleteEmployee)
		}

		// Daily register (cash closing) — POS and Daily Sales also need access
		// to keep the register in sync with completed transactions.
		reg := authed.Group("/daily-register")
		reg.Use(middleware.RequireAnyPermission(
			models.TabType("daily-calc"),
			models.TabType("daily-sales"),
			models.TabType("pos"),
		))
		{
			reg.GET("", d.GetDailyRegister)
			reg.PUT("", d.PutDailyRegister)
		}

		// Invoice config — singleton GET/PUT
		inv2 := authed.Group("/invoice-config")
		{
			inv2.GET("", d.GetInvoiceConfig) // any authenticated employee may read (needed to print invoices)
			inv2.PUT("", middleware.RequirePermission(models.TabType("invoice-settings")), d.PutInvoiceConfig)
		}

		// AI-powered OCR invoice ingestion + clinical assistant
		authed.POST("/ocr/parse-bill", middleware.RequirePermission(models.TabType("inward-ocr")), d.ParseBill)
		authed.POST("/ai/ask", d.AskAI) // any authenticated employee may consult the assistant

		// Operator-supplied OpenAI-compatible AI provider config (Settings ->
		// AI OCR / Vision Model) — admin only, since it holds a live API key
		// and controls where bill images get sent.
		aic := authed.Group("/ai-config")
		aic.Use(middleware.RequireAdmin())
		{
			aic.GET("", d.GetAIProviderConfig)
			aic.POST("", d.PutAIProviderConfig)
			aic.DELETE("", d.DeleteAIProviderConfig)
		}

		// Master Security PIN — a second factor for the highest-risk admin
		// actions (System Reset). Verify is rate-limited on top of its own
		// per-account lockout since a 4-digit PIN is inherently brute-forceable.
		sec := authed.Group("/security/master-pin")
		{
			sec.GET("", d.GetMasterPinStatus)
			sec.PUT("", middleware.RequireAdmin(), d.SetMasterPin)
			sec.POST("/verify", middleware.RateLimit(10, time.Minute), d.VerifyMasterPin)
		}

		// S3-compatible offsite backup — admin only across the board: every
		// route here either exposes/alters where the org's full database can
		// be exfiltrated to, or overwrites the live database outright.
		bk := authed.Group("/backup")
		bk.Use(middleware.RequireAdmin())
		{
			bk.GET("/config", d.GetBackupConfig)
			bk.POST("/config", d.PutBackupConfig)
			bk.DELETE("/config", d.DeleteBackupConfig)
			bk.GET("/status", d.GetBackupStatus)
			bk.GET("", d.ListBackups)
			bk.POST("", d.TriggerBackup)
			bk.POST("/:id/restore", d.RestoreBackup)
			bk.GET("/download", d.DownloadLocalBackup)
			bk.POST("/restore-upload", d.RestoreFromUpload)
			bk.GET("/local", d.GetLocalBackupStatus)
			bk.PUT("/local", d.PutLocalBackupConfig)
			bk.POST("/local", d.TriggerLocalBackup)
			bk.POST("/local/restore-upload", d.RestoreEncryptedUpload)
			bk.GET("/local/:id/download", d.DownloadStoredLocalBackup)
			bk.POST("/local/:id/restore", d.RestoreStoredLocalBackup)
		}
	}
}

package handlers

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kinetirx/backend/internal/httpx"
	"kinetirx/backend/internal/models"
)

type doctorInput struct {
	ID            string `json:"id"`
	Name          string `json:"name" binding:"required"`
	Qualification string `json:"qualification"`
	Specialty     string `json:"specialty"`
	Phone         string `json:"phone"`
	Clinic        string `json:"clinic"`
	Address       string `json:"address"`
}

const doctorColumns = `id, name, qualification, specialty, phone, clinic, address, created_at, updated_at`

func scanDoctor(row pgx.Row) (models.DoctorProfile, error) {
	var doctor models.DoctorProfile
	err := row.Scan(&doctor.ID, &doctor.Name, &doctor.Qualification, &doctor.Specialty, &doctor.Phone,
		&doctor.Clinic, &doctor.Address, &doctor.CreatedAt, &doctor.UpdatedAt)
	return doctor, err
}

func normalizeDoctorInput(in *doctorInput) {
	in.Name = strings.TrimSpace(in.Name)
	in.Qualification = strings.TrimSpace(in.Qualification)
	in.Specialty = strings.TrimSpace(in.Specialty)
	in.Phone = strings.TrimSpace(in.Phone)
	in.Clinic = strings.TrimSpace(in.Clinic)
	in.Address = strings.TrimSpace(in.Address)
}

func (d *Deps) ListDoctors(c *gin.Context) {
	rows, err := d.DB.Query(c.Request.Context(),
		`SELECT `+doctorColumns+` FROM doctors ORDER BY lower(name), name`)
	if err != nil {
		httpx.Internal(c, "Failed to list doctors")
		return
	}
	defer rows.Close()

	out := []models.DoctorProfile{}
	for rows.Next() {
		doctor, err := scanDoctor(rows)
		if err != nil {
			httpx.Internal(c, "Failed to read doctor profile")
			return
		}
		out = append(out, doctor)
	}
	if err := rows.Err(); err != nil {
		httpx.Internal(c, "Failed to read doctor profiles")
		return
	}
	httpx.OK(c, out)
}

func (d *Deps) GetDoctor(c *gin.Context) {
	doctor, err := scanDoctor(d.DB.QueryRow(c.Request.Context(),
		`SELECT `+doctorColumns+` FROM doctors WHERE id = $1`, c.Param("id")))
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Doctor profile not found")
		return
	}
	if err != nil {
		httpx.Internal(c, "Failed to load doctor profile")
		return
	}
	httpx.OK(c, doctor)
}

func (d *Deps) CreateDoctor(c *gin.Context) {
	var in doctorInput
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid doctor profile: "+err.Error())
		return
	}
	normalizeDoctorInput(&in)
	if in.Name == "" {
		httpx.BadRequest(c, "Doctor name is required")
		return
	}
	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}

	doctor, err := scanDoctor(d.DB.QueryRow(c.Request.Context(),
		`INSERT INTO doctors (id, name, qualification, specialty, phone, clinic, address)
		 VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING `+doctorColumns,
		id, in.Name, in.Qualification, in.Specialty, in.Phone, in.Clinic, in.Address))
	if err != nil {
		httpx.Conflict(c, "Failed to create doctor profile (id or name may already exist): "+err.Error())
		return
	}
	d.Events.Publish("doctors")
	httpx.Created(c, doctor)
}

func (d *Deps) UpdateDoctor(c *gin.Context) {
	var in doctorInput
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid doctor profile: "+err.Error())
		return
	}
	normalizeDoctorInput(&in)
	if in.Name == "" {
		httpx.BadRequest(c, "Doctor name is required")
		return
	}

	doctor, err := scanDoctor(d.DB.QueryRow(c.Request.Context(),
		`UPDATE doctors SET name = $2, qualification = $3, specialty = $4, phone = $5,
		 clinic = $6, address = $7, updated_at = now()
		 WHERE id = $1 RETURNING `+doctorColumns,
		c.Param("id"), in.Name, in.Qualification, in.Specialty, in.Phone, in.Clinic, in.Address))
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Doctor profile not found")
		return
	}
	if err != nil {
		httpx.Conflict(c, "Failed to update doctor profile (name may already exist): "+err.Error())
		return
	}
	d.Events.Publish("doctors")
	httpx.OK(c, doctor)
}

func (d *Deps) DeleteDoctor(c *gin.Context) {
	tag, err := d.DB.Exec(c.Request.Context(), `DELETE FROM doctors WHERE id = $1`, c.Param("id"))
	if err != nil {
		httpx.Internal(c, "Failed to delete doctor profile")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.NotFound(c, "Doctor profile not found")
		return
	}
	d.Events.Publish("doctors")
	httpx.NoContent(c)
}

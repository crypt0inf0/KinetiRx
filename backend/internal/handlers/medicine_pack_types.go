package handlers

import (
	"errors"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"kinetirx/backend/internal/httpx"
	"kinetirx/backend/internal/models"
)

type medicinePackTypeInput struct {
	ID   string `json:"id"`
	Name string `json:"name" binding:"required"`
}

const medicinePackTypeColumns = `id, name, created_at, updated_at`

func scanMedicinePackType(row pgx.Row) (models.MedicinePackType, error) {
	var packType models.MedicinePackType
	err := row.Scan(&packType.ID, &packType.Name, &packType.CreatedAt, &packType.UpdatedAt)
	return packType, err
}

func (d *Deps) ListMedicinePackTypes(c *gin.Context) {
	rows, err := d.DB.Query(c.Request.Context(), `SELECT `+medicinePackTypeColumns+` FROM medicine_pack_types ORDER BY name ASC`)
	if err != nil {
		httpx.Internal(c, "Failed to list medicine pack types")
		return
	}
	defer rows.Close()

	out := []models.MedicinePackType{}
	for rows.Next() {
		packType, err := scanMedicinePackType(rows)
		if err != nil {
			httpx.Internal(c, "Failed to read medicine pack type row")
			return
		}
		out = append(out, packType)
	}
	httpx.OK(c, out)
}

func (d *Deps) GetMedicinePackType(c *gin.Context) {
	row := d.DB.QueryRow(c.Request.Context(), `SELECT `+medicinePackTypeColumns+` FROM medicine_pack_types WHERE id = $1`, c.Param("id"))
	packType, err := scanMedicinePackType(row)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Medicine pack type not found")
		return
	}
	if err != nil {
		httpx.Internal(c, "Failed to load medicine pack type")
		return
	}
	httpx.OK(c, packType)
}

func (d *Deps) CreateMedicinePackType(c *gin.Context) {
	var in medicinePackTypeInput
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid medicine pack type payload: "+err.Error())
		return
	}
	id := in.ID
	if id == "" {
		id = uuid.NewString()
	}
	row := d.DB.QueryRow(c.Request.Context(),
		`INSERT INTO medicine_pack_types (id, name) VALUES ($1,$2) RETURNING `+medicinePackTypeColumns,
		id, in.Name)
	packType, err := scanMedicinePackType(row)
	if err != nil {
		httpx.Conflict(c, "Failed to create medicine pack type (name may already exist): "+err.Error())
		return
	}
	httpx.Created(c, packType)
}

func (d *Deps) UpdateMedicinePackType(c *gin.Context) {
	var in medicinePackTypeInput
	if err := c.ShouldBindJSON(&in); err != nil {
		httpx.BadRequest(c, "Invalid medicine pack type payload: "+err.Error())
		return
	}
	row := d.DB.QueryRow(c.Request.Context(),
		`UPDATE medicine_pack_types SET name = $2, updated_at = now() WHERE id = $1 RETURNING `+medicinePackTypeColumns,
		c.Param("id"), in.Name)
	packType, err := scanMedicinePackType(row)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.NotFound(c, "Medicine pack type not found")
		return
	}
	if err != nil {
		httpx.Internal(c, "Failed to update medicine pack type (name may already exist): "+err.Error())
		return
	}
	httpx.OK(c, packType)
}

func (d *Deps) DeleteMedicinePackType(c *gin.Context) {
	tag, err := d.DB.Exec(c.Request.Context(), `DELETE FROM medicine_pack_types WHERE id = $1`, c.Param("id"))
	if err != nil {
		httpx.Internal(c, "Failed to delete medicine pack type")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.NotFound(c, "Medicine pack type not found")
		return
	}
	httpx.NoContent(c)
}

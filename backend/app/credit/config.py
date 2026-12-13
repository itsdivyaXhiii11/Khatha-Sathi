"""Tunable thresholds for credit intelligence.

Every number the shopkeeper sees comes from these rules plus recorded events, so they
live in one place, are validated, and are stored per shop (see app/api/routes.py).
"""

from __future__ import annotations

from pydantic import BaseModel, Field, model_validator


class CreditConfig(BaseModel):
    # --- when is a credit "on time"? ---
    terms_days: int = Field(15, ge=1, le=365, description="Days a customer normally gets to repay a credit.")
    grace_days: int = Field(1, ge=0, le=30, description="Extra days before a payment counts as late.")

    # --- reliability score ---
    min_evaluated_credits: int = Field(3, ge=1, le=50, description="Fewer repaid/overdue credits than this = insufficient data.")
    delay_cap_days: int = Field(30, ge=1, le=365, description="Average delay at or beyond this earns 0 delay points.")
    weight_on_time: float = Field(0.50, ge=0, le=1)
    weight_delay: float = Field(0.25, ge=0, le=1)
    weight_promises: float = Field(0.25, ge=0, le=1)
    good_score: int = Field(75, ge=1, le=100)
    fair_score: int = Field(50, ge=1, le=100)

    # --- safe credit check ---
    default_credit_limit: int = Field(5000, ge=1, description="Rupees a customer may owe in total unless set per customer.")
    near_limit_ratio: float = Field(0.8, gt=0, le=1)
    overdue_amber_days: int = Field(7, ge=1, le=365)
    overdue_red_days: int = Field(30, ge=1, le=365)
    promise_window: int = Field(5, ge=1, le=20, description="How many recent resolved promises to look at.")
    broken_amber: int = Field(2, ge=1, le=20)
    broken_red: int = Field(3, ge=1, le=20)

    # --- collections forecast ---
    forecast_horizon_days: int = Field(7, ge=1, le=60)
    forecast_min_promises: int = Field(3, ge=1, le=20, description="Resolved promises needed before promise history sets the odds.")
    forecast_default_probability: float = Field(0.5, ge=0, le=1, description="Odds used for a customer with no history.")

    @model_validator(mode="after")
    def _consistent(self) -> "CreditConfig":
        total = self.weight_on_time + self.weight_delay + self.weight_promises
        if abs(total - 1.0) > 1e-9:
            raise ValueError("weight_on_time + weight_delay + weight_promises must add up to 1")
        if self.fair_score >= self.good_score:
            raise ValueError("fair_score must be lower than good_score")
        if self.overdue_amber_days >= self.overdue_red_days:
            raise ValueError("overdue_amber_days must be lower than overdue_red_days")
        if self.broken_amber >= self.broken_red:
            raise ValueError("broken_amber must be lower than broken_red")
        return self

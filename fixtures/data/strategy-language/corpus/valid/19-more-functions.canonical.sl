version v1

if competitors_out_of_reach_now() > 0 or competitors_out_of_reach() > 0 and since_competitor_below_floor_in_seconds() < 6 * 3600 then
    return stay
end

if has_last_change() and is_last_change_hike() then
    return stay
end

if stock_quantity() > 0 and my_units_sold_in_7_days() > 0 then
    return stay
end

if mapped_unit_cost_in_cents() > 0 and real_unit_cost_in_cents() > 0 then
    return stay
end

return stay
